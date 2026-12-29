import type { CellValue, QueryResult, SqlParameter } from "./api";
import { quoteIdentifier, quoteLiteral, str } from "./catalog";
import { msg } from "./i18n";
import { tokenizeVariants, type Dialect, type SqlToken } from "./sql";

/**
 * 結果のグリッド編集。
 *
 * 1 つのテーブルからの単純な SELECT の結果だけを編集できるようにし、編集した内容から
 * UPDATE / DELETE / INSERT を組み立てる。行は主キーで特定するので、主キーの列がすべて結果にあることが条件。
 * 値は SQL に埋め込まず、Data API のパラメーターで渡す（MySQL のバックスラッシュの扱いなど、DB の設定に左右されないように）。
 *
 * 流れ: `parseEditableSelect`（実行した SQL を読む）→ `tableColumnsSql` / `parseTableColumns`（主キーと型を取る）
 * → `resolveEditTarget`（結果の列とテーブルの列を対応付ける）→ `planStatements`（編集から SQL を組み立てる）
 */

/** SELECT の列の並びの 1 項目。 */
export type SelectItem =
  /** `*` や `t.*`。テーブルのすべての列に展開される。 */
  | { kind: "all" }
  /** 列をそのまま出す項目（別名は付いていてもよい）。`name` は DB での列名（PostgreSQL の引用符なしは小文字にしたもの）。 */
  | { kind: "column"; name: string }
  /** 式など、テーブルの列と対応付けられない項目。結果では読み取り専用の列になる。 */
  | { kind: "expression" };

/** 編集できる形の SELECT を読み取った結果。 */
export interface EditableSelect {
  /** FROM に書かれたテーブルの参照（引用符を含めて書かれたまま）。組み立てる SQL にもそのまま使う。 */
  tableSql: string;
  /** スキーマ（MySQL ではデータベース）の名前。書かれていなければ null。 */
  schema: string | null;
  /** テーブルの名前（引用符を外したもの）。 */
  table: string;
  items: SelectItem[];
}

/** 結果を編集できない理由。 */
export interface NotEditable {
  reason: string;
}

/** 1 つのテーブルからの SELECT で使えない語（括弧の外にあるとき）。 */
const UNSUPPORTED_WORDS = new Set([
  "DISTINCT",
  "GROUP",
  "HAVING",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "JOIN",
  "STRAIGHT_JOIN",
  "WINDOW",
  "INTO",
]);

/** テーブルの参照のあとに続いてよい語。 */
const CLAUSES_AFTER_TABLE = new Set(["WHERE", "ORDER", "LIMIT", "OFFSET", "FETCH", "FOR", "LOCK"]);

/** 引用符なしで書くと列ではなく値になる語（`SELECT user FROM t` は PostgreSQL では現在のユーザー）。 */
const VALUE_WORDS = new Set([
  "NULL",
  "TRUE",
  "FALSE",
  "DEFAULT",
  "USER",
  "CURRENT_USER",
  "SESSION_USER",
  "CURRENT_ROLE",
  "CURRENT_CATALOG",
  "CURRENT_SCHEMA",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "CURRENT_TIMESTAMP",
  "LOCALTIME",
  "LOCALTIMESTAMP",
]);

const simpleSelectOnly = () => ({ reason: msg.value.notEditable.simpleSelectOnly });

/**
 * 実行した SQL が、編集できる形の SELECT かを読み取る。
 * 対象は `SELECT <列の並び> FROM <テーブル> [別名] [WHERE / ORDER BY / LIMIT ...]` の形だけ。
 * JOIN・カンマでの複数テーブル・サブクエリの FROM・DISTINCT・GROUP BY・UNION・WITH などは対象外。
 */
export function parseEditableSelect(sql: string, dialect: Dialect): EditableSelect | NotEditable {
  // DB の設定（バックスラッシュの扱いなど）で文の形が変わると、別の行を編集してしまうおそれがある。
  // すべての解釈で同じ形に読めるときだけ編集できるようにする
  const [first, ...others] = tokenizeVariants(sql, dialect).map((tokens) => parseTokens(tokens, dialect));
  if ("reason" in first) return first;
  const shape = JSON.stringify(first);
  if (others.some((other) => JSON.stringify(other) !== shape)) {
    return { reason: msg.value.notEditable.ambiguous };
  }
  return first;
}

function parseTokens(tokens: SqlToken[], dialect: Dialect): EditableSelect | NotEditable {
  // 末尾のセミコロンは除く。途中にあれば複数の文
  while (tokens.length > 0 && tokens[tokens.length - 1].kind === "semi") tokens.pop();
  if (tokens.some((t) => t.kind === "semi")) return simpleSelectOnly();
  if (tokens[0]?.word !== "SELECT") return simpleSelectOnly();
  const top = tokens.filter((t) => t.depth === 0);
  const unsupported = top.find((t) => t.word !== null && UNSUPPORTED_WORDS.has(t.word));
  if (unsupported) return { reason: msg.value.notEditable.unsupported(unsupported.word ?? "") };

  const from = tokens.findIndex((t) => t.depth === 0 && t.word === "FROM");
  if (from < 0) return simpleSelectOnly();
  const items = splitAtCommas(tokens.slice(1, from)).map((item) => readItem(item, dialect));
  if (items.length === 0) return simpleSelectOnly();

  // FROM のあと: [スキーマ.]テーブル [[AS] 別名]
  let i = from + 1;
  const names: string[] = [];
  const tableStart = i;
  for (;;) {
    const name = identifier(tokens[i], dialect);
    if (name === null) return simpleSelectOnly();
    names.push(name);
    i++;
    if (tokens[i]?.text !== ".") break;
    i++;
  }
  if (names.length > 2) return simpleSelectOnly();
  const tableSql = tokens
    .slice(tableStart, i)
    .map((t) => t.text)
    .join("");
  if (tokens[i]?.word === "AS") i++;
  if (tokens[i] && !CLAUSES_AFTER_TABLE.has(tokens[i].word ?? "") && identifier(tokens[i], dialect) !== null) i++;
  if (tokens[i] && !CLAUSES_AFTER_TABLE.has(tokens[i].word ?? "")) return simpleSelectOnly();

  return {
    tableSql,
    schema: names.length === 2 ? names[0] : null,
    table: names[names.length - 1],
    items,
  };
}

/** 括弧の外のカンマで区切る。 */
function splitAtCommas(tokens: SqlToken[]): SqlToken[][] {
  const parts: SqlToken[][] = [[]];
  for (const t of tokens) {
    if (t.depth === 0 && t.text === ",") parts.push([]);
    else parts[parts.length - 1].push(t);
  }
  return parts.filter((p) => p.length > 0);
}

/** 列の並びの 1 項目を読む。`[修飾.]列 [[AS] 別名]` なら列、`[修飾.]*` ならすべての列、それ以外は式。 */
function readItem(tokens: SqlToken[], dialect: Dialect): SelectItem {
  if (tokens.length === 1 && tokens[0].text === "*") return { kind: "all" };
  let i = 0;
  let name: string | null = null;
  for (;;) {
    const t = tokens[i];
    if (t?.text === "*" && i > 0 && i === tokens.length - 1) return { kind: "all" };
    name = identifier(t, dialect);
    if (name === null) return { kind: "expression" };
    if (t.word !== null && VALUE_WORDS.has(t.word)) return { kind: "expression" };
    i++;
    if (tokens[i]?.text !== ".") break;
    i++;
  }
  // 別名は列の対応付けに関係しない（結果の列は位置で対応付ける）
  if (tokens[i]?.word === "AS") i++;
  if (i < tokens.length && identifier(tokens[i], dialect) !== null) i++;
  return i === tokens.length ? { kind: "column", name } : { kind: "expression" };
}

/**
 * 識別子のトークンなら、DB での名前を返す。識別子でなければ null。
 * MySQL は `` `...` ``、PostgreSQL は `"..."` を識別子として扱う（MySQL の `"..."` は文字列）。
 * PostgreSQL の引用符なしの識別子は、DB と同じく小文字にする。
 */
function identifier(token: SqlToken | undefined, dialect: Dialect): string | null {
  if (!token) return null;
  if (token.kind === "word") return dialect === "postgresql" ? token.text.toLowerCase() : token.text;
  const q = dialect === "mysql" ? "`" : '"';
  const t = token.text;
  if (token.kind === "other" && t.length >= 2 && t.startsWith(q) && t.endsWith(q)) {
    return t.slice(1, -1).split(q + q).join(q);
  }
  return null;
}

/** 編集の対象のテーブルの列。 */
export interface TableColumn {
  name: string;
  /**
   * パラメーターを変換する型。
   * - PostgreSQL: すべての値に使う（`"pg_catalog"."varchar"` のような、スキーマ付きの型の名前）。
   *   `varchar(10)` や `character`（= `char(1)`）への明示的な変換は値を黙って切り詰めるため、長さの修飾のない型の名前を使う。
   * - MySQL: WHERE の主キーの比較だけに使う（`SIGNED` / `UNSIGNED` / `DECIMAL(20,4)`。それ以外の型は空）。
   *   数値の列と文字列を比べると double で比べるため、大きな BIGINT などで別の行にも一致してしまうのを防ぐ。
   */
  castType: string;
  primaryKey: boolean;
  /** 画面で値を編集できる列か。バイナリ（16 進で表示している）や配列の型と、生成列（値を書き込めない）は編集できない。 */
  editable: boolean;
}

/** MySQL で、値を文字列で受け渡せない型（バイナリと空間データ）。 */
const MYSQL_UNEDITABLE_TYPES = new Set([
  "binary",
  "varbinary",
  "tinyblob",
  "blob",
  "mediumblob",
  "longblob",
  "bit",
  "geometry",
  "point",
  "linestring",
  "polygon",
  "multipoint",
  "multilinestring",
  "multipolygon",
  "geometrycollection",
  "geomcollection",
  "vector",
]);

/** テーブルの列（名前・型・主キーか）を取得する SQL。読み取りだけを行う。 */
export function tableColumnsSql(select: EditableSelect, dialect: Dialect): string {
  if (dialect === "mysql") {
    const schema = select.schema === null ? "DATABASE()" : quoteLiteral(select.schema, "mysql");
    return (
      "SELECT c.COLUMN_NAME, c.DATA_TYPE, c.COLUMN_KEY, t.TABLE_TYPE, c.COLUMN_TYPE, c.EXTRA" +
      " FROM information_schema.COLUMNS c JOIN information_schema.TABLES t" +
      " ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME" +
      ` WHERE c.TABLE_SCHEMA = ${schema} AND c.TABLE_NAME = ${quoteLiteral(select.table, "mysql")}` +
      " ORDER BY c.ORDINAL_POSITION"
    );
  }
  // 引用符やスキーマの省略（search_path）は、SQL に書かれたままの参照を to_regclass に渡して DB に解決させる
  const rel = `to_regclass(${quoteLiteral(select.tableSql, "postgresql")})`;
  return (
    "SELECT a.attname, format('%I.%I', tn.nspname, t.typname)," +
    " EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY (i.indkey))," +
    // 編集できる型か（配列と bytea は 16 進や JSON の書き方で表示しているので、そのまま書き戻せない）
    // （bytea を元にしたドメインも、ドメインの元の型を最後までたどって判定する）
    " t.typcategory <> 'A' AND NOT EXISTS (WITH RECURSIVE b(oid, base) AS (SELECT t.oid, t.typbasetype" +
    " UNION ALL SELECT p.oid, p.typbasetype FROM pg_type p JOIN b ON p.oid = b.base)" +
    " SELECT 1 FROM b WHERE b.oid = 'pg_catalog.bytea'::regtype)" +
    // 生成列（GENERATED ALWAYS AS ... STORED）には書き込めない
    " AND a.attgenerated = ''," +
    " c.relkind::text" +
    " FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_type t ON t.oid = a.atttypid" +
    " JOIN pg_namespace tn ON tn.oid = t.typnamespace" +
    ` WHERE a.attrelid = ${rel} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`
  );
}

/** `tableColumnsSql` の結果を読み取る。テーブル（ビューを除く）が見つからなければ理由を返す。 */
export function parseTableColumns(result: QueryResult, dialect: Dialect): TableColumn[] | NotEditable {
  if (result.rows.length === 0) return { reason: msg.value.notEditable.tableNotFound };
  if (dialect === "mysql") {
    if (str(result.rows[0][3]) !== "BASE TABLE") return { reason: msg.value.notEditable.view };
    return result.rows.map((r) => ({
      name: str(r[0]),
      castType: mysqlCastType(str(r[1]), str(r[4])),
      primaryKey: str(r[2]) === "PRI",
      // 生成列（EXTRA が VIRTUAL GENERATED / STORED GENERATED）には書き込めない
      editable: !MYSQL_UNEDITABLE_TYPES.has(str(r[1]).toLowerCase()) && !/\bGENERATED\b/i.test(str(r[5])),
    }));
  }
  // r: テーブル、p: パーティションテーブル
  if (!["r", "p"].includes(str(result.rows[0][4]))) return { reason: msg.value.notEditable.view };
  return result.rows.map((r) => ({
    name: str(r[0]),
    castType: str(r[1]),
    primaryKey: r[2] === true || r[2] === "t",
    editable: r[3] === true || r[3] === "t",
  }));
}

const MYSQL_INTEGER_TYPES = new Set(["tinyint", "smallint", "mediumint", "int", "integer", "bigint"]);

/** MySQL の列の型（DATA_TYPE と COLUMN_TYPE）から、WHERE で比べるときに変換する型を決める。 */
function mysqlCastType(dataType: string, columnType: string): string {
  const type = dataType.toLowerCase();
  const unsigned = /\bunsigned\b/i.test(columnType);
  if (MYSQL_INTEGER_TYPES.has(type)) return unsigned ? "UNSIGNED" : "SIGNED";
  if (type === "decimal" || type === "numeric") {
    // `decimal(20,4) unsigned zerofill` → `DECIMAL(20,4)`
    const precision = /\(\s*\d+\s*(,\s*\d+\s*)?\)/.exec(columnType)?.[0] ?? "";
    return `DECIMAL${precision.replace(/\s/g, "")}`;
  }
  return "";
}

/** 編集できる結果の、テーブルとの対応。 */
export interface EditTarget {
  tableSql: string;
  /** 結果の列ごとの、テーブルの列。読み取り専用の列（式・同じ列の 2 回目・編集できない型）は null。 */
  columns: (TableColumn | null)[];
  /** 主キーの列と、その結果での位置。 */
  keys: { index: number; column: TableColumn }[];
}

/**
 * 結果の列とテーブルの列を、位置で対応付ける（`*` はテーブルの列の順に展開する）。
 * 主キーの列がすべて結果になければ、行を特定できないので編集できない。
 */
export function resolveEditTarget(
  select: EditableSelect,
  tableColumns: TableColumn[],
  resultColumnCount: number,
  dialect: Dialect,
): EditTarget | NotEditable {
  const same = (a: string, b: string) => (dialect === "mysql" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const expanded = select.items.flatMap((item): (TableColumn | null)[] => {
    if (item.kind === "all") return tableColumns;
    if (item.kind === "expression") return [null];
    return [tableColumns.find((c) => same(c.name, item.name)) ?? null];
  });
  if (expanded.length !== resultColumnCount) return { reason: msg.value.notEditable.columnMismatch };

  const seen = new Set<TableColumn>();
  const keys: EditTarget["keys"] = [];
  const columns = expanded.map((column, index) => {
    if (!column || seen.has(column)) return null;
    seen.add(column);
    if (column.primaryKey) keys.push({ index, column });
    return column.editable ? column : null;
  });

  const primary = tableColumns.filter((c) => c.primaryKey);
  if (primary.length === 0) return { reason: msg.value.notEditable.noPrimaryKey };
  const missing = primary.filter((c) => !seen.has(c));
  if (missing.length > 0) {
    return { reason: msg.value.notEditable.keyMissing(missing.map((c) => c.name)) };
  }
  const uneditableKey = primary.find((c) => !c.editable);
  if (uneditableKey) return { reason: msg.value.notEditable.keyNotEditable(uneditableKey.name) };
  return { tableSql: select.tableSql, columns, keys };
}

/** 結果を編集できるかどうか。確かめている途中か、編集できる（対象のテーブルとの対応）か、編集できない（理由）か。 */
export type EditState =
  | { status: "checking" }
  | { status: "ok"; target: EditTarget }
  | { status: "unavailable"; reason: string };

/** 画面で入力した値。null は NULL。 */
export type EditValue = string | null;

/**
 * 保存していない編集。行は結果の `rows` の添字、列は結果の列の添字で表す。
 * 追加した行で値を入れていない列は、INSERT に含めない（DB の既定値になる）。
 */
export interface GridChanges {
  updates: Record<number, Record<number, EditValue>>;
  deleted: Record<number, true>;
  inserts: Record<number, EditValue>[];
}

/** 編集のない状態。 */
export function emptyChanges(): GridChanges {
  return { updates: {}, deleted: {}, inserts: [] };
}

/**
 * 既存の行のセルの編集を `changes` に反映する（その場で書き換える）。元の値に戻したら変更から消し、
 * 変更がなくなった行も消す（空の行が残ると、件数に数えるのに保存する文がない状態になるため）。
 */
export function setCellChange(changes: GridChanges, row: number, col: number, original: CellValue, value: EditValue) {
  const updates = changes.updates;
  const changed = changedValue(original, value);
  if (changed) {
    (updates[row] ??= {})[col] = changed.value;
  } else if (updates[row]) {
    delete updates[row][col];
    if (Object.keys(updates[row]).length === 0) delete updates[row];
  }
}

/** 保存すると実行する文の数（削除する行の変更は数えない）。 */
export function changeCount(changes: GridChanges): number {
  const updated = Object.keys(changes.updates).filter((row) => !changes.deleted[Number(row)]).length;
  return updated + Object.keys(changes.deleted).length + changes.inserts.length;
}

/** セルの値を表示する文字列。 */
export function displayValue(value: CellValue): string {
  if (value === null) return "NULL";
  if (Array.isArray(value)) return JSON.stringify(value);
  return String(value);
}

/** 既存の行のセルを編集したときに、変更として残す値。元の値と同じなら null（変更なし）。 */
export function changedValue(original: CellValue, value: EditValue): { value: EditValue } | null {
  if (value === null) return original === null ? null : { value };
  if (original !== null && value === displayValue(original)) return null;
  return { value };
}

/** 保存のときに実行する 1 文。 */
export interface PlannedStatement {
  sql: string;
  parameters: SqlParameter[];
  /** 確認ダイアログに出す SQL（パラメーターの値を埋め込んだもの）。 */
  preview: string;
  /** 対象の行が 1 行でなければ失敗とみなすか。 */
  expectOneRow: boolean;
  /**
   * MySQL の UPDATE で、更新件数が 0 のときに実行する、行がまだあるかを確かめる SELECT。
   * MySQL は値が変わらなかった行を更新件数に数えないため、0 件だけでは行がないのか値が同じだったのか分からない。
   * 結果が 1 行でなければ、対象の行がないとみなす。最新の行を読むよう FOR UPDATE を付ける。
   */
  existsCheck?: { sql: string; parameters: SqlParameter[] };
}

/**
 * 編集から、保存のときに実行する文を組み立てる。DELETE → UPDATE → INSERT の順
 * （削除で空いた一意の値を、更新や追加で使えるように）。削除する行の変更は捨てる。
 * UPDATE / DELETE の WHERE には、編集する前の主キーの値を使う。
 */
export function planStatements(
  target: EditTarget,
  result: QueryResult,
  changes: GridChanges,
  dialect: Dialect,
): PlannedStatement[] {
  const statements: PlannedStatement[] = [];
  const builder = () => {
    const parameters: SqlParameter[] = [];
    const preview: string[] = [];
    const sql: string[] = [];
    return {
      text(s: string) {
        sql.push(s);
        preview.push(s);
      },
      /** `inWhere`: WHERE の主キーの比較か（MySQL ではそのときだけ型を変換する。`TableColumn.castType` を参照）。 */
      value(column: TableColumn, value: EditValue, inWhere = false) {
        const name = `p${parameters.length + 1}`;
        parameters.push({ name, value });
        const cast = dialect === "postgresql" || (inWhere && column.castType !== "");
        sql.push(cast ? `CAST(:${name} AS ${column.castType})` : `:${name}`);
        preview.push(value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`);
      },
      build() {
        return { sql: sql.join(""), parameters, preview: preview.join("") };
      },
      done(expectOneRow: boolean, existsCheck?: PlannedStatement["existsCheck"]) {
        statements.push({ ...this.build(), expectOneRow, ...(existsCheck && { existsCheck }) });
      },
    };
  };
  const q = (column: TableColumn) => quoteIdentifier(column.name, dialect);
  const where = (b: ReturnType<typeof builder>, row: CellValue[]) => {
    b.text(" WHERE ");
    target.keys.forEach(({ index, column }, n) => {
      if (n > 0) b.text(" AND ");
      b.text(`${q(column)} = `);
      b.value(column, keyValue(row[index]), true);
    });
  };

  const rowsOf = (record: Record<number, unknown>) =>
    Object.keys(record)
      .map(Number)
      .sort((a, b) => a - b);

  for (const r of rowsOf(changes.deleted)) {
    const b = builder();
    b.text(`DELETE FROM ${target.tableSql}`);
    where(b, result.rows[r]);
    b.done(true);
  }
  for (const r of rowsOf(changes.updates)) {
    if (changes.deleted[r]) continue;
    const cells = editedCells(target, changes.updates[r]);
    if (cells.length === 0) continue;
    const b = builder();
    b.text(`UPDATE ${target.tableSql} SET `);
    cells.forEach(([column, v], n) => {
      if (n > 0) b.text(", ");
      b.text(`${q(column)} = `);
      b.value(column, v);
    });
    where(b, result.rows[r]);
    if (dialect === "postgresql") {
      b.done(true);
    } else {
      // MySQL は値が変わらなかった行を更新件数に数えないため、0 件なら行があるかを別に確かめる
      // FOR UPDATE で最新のコミット済みの行を読む（ロックしない SELECT は、REPEATABLE READ では
      // トランザクションの最初の読み取りのときのスナップショットを読み、消えた行も「ある」と見えてしまう）
      const check = builder();
      check.text(`SELECT 1 FROM ${target.tableSql}`);
      where(check, result.rows[r]);
      check.text(" FOR UPDATE");
      const { sql, parameters } = check.build();
      b.done(false, { sql, parameters });
    }
  }
  for (const insert of changes.inserts) {
    const cells = editedCells(target, insert);
    const b = builder();
    if (cells.length === 0) {
      b.text(dialect === "mysql" ? `INSERT INTO ${target.tableSql} () VALUES ()` : `INSERT INTO ${target.tableSql} DEFAULT VALUES`);
    } else {
      b.text(`INSERT INTO ${target.tableSql} (${cells.map(([column]) => q(column)).join(", ")}) VALUES (`);
      cells.forEach(([column, v], n) => {
        if (n > 0) b.text(", ");
        b.value(column, v);
      });
      b.text(")");
    }
    b.done(true);
  }
  return statements;
}

/** 編集したセル（列の添字 → 値）を、テーブルの列と値の組にする。編集できない列のセルは含めない。 */
function editedCells(target: EditTarget, cells: Record<number, EditValue>): [TableColumn, EditValue][] {
  return Object.entries(cells).flatMap(([c, v]) => {
    const column = target.columns[Number(c)];
    return column ? [[column, v] as [TableColumn, EditValue]] : [];
  });
}

/** 主キーの値を、パラメーターで渡す文字列にする。 */
function keyValue(value: CellValue): string {
  return typeof value === "string" ? value : displayValue(value);
}
