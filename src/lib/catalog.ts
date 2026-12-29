import type { CellValue, QueryResult } from "./api";
import type { Dialect } from "./sql";

/**
 * ツリーに出すデータベースとテーブルの一覧を取得する SQL と、その結果の読み取り。
 * どの SQL も読み取りだけを行う。
 */

/** データベースの一覧を取得する SQL。 */
export function listDatabasesSql(dialect: Dialect): string {
  return dialect === "mysql" ? "SHOW DATABASES" : "SELECT datname FROM pg_database ORDER BY datname";
}

const SYSTEM_DATABASES: Record<Dialect, ReadonlySet<string>> = {
  mysql: new Set(["information_schema", "mysql", "performance_schema", "sys"]),
  postgresql: new Set(["template0", "template1", "rdsadmin"]),
};

/** DB やクラウド（RDS の `rdsadmin` など）の管理に使うデータベースか。利用者のデータは入っていない。 */
export function isSystemDatabase(name: string, dialect: Dialect): boolean {
  return SYSTEM_DATABASES[dialect].has(name);
}

/** 表示するデータベース。`includeSystem` が false ならシステム用を除く（エンジンが未設定なら判定できないので除かない）。 */
export function visibleDatabases(names: string[], includeSystem: boolean, dialect: Dialect | ""): string[] {
  return includeSystem || !dialect ? names : names.filter((name) => !isSystemDatabase(name, dialect));
}

/**
 * 実行先のデータベースの選択肢。今のデータベースが一覧にない（一覧の取得前や、システム用を隠しているとき）なら先頭に足す。
 * 「指定しない」（空文字）は含めない。
 */
export function databaseChoices(visible: string[], current: string): string[] {
  return current && !visible.includes(current) ? [current, ...visible] : visible;
}

/** 一覧の SQL の結果からデータベース名を取り出し、名前の順に並べる。 */
export function databaseNames(result: QueryResult): string[] {
  return result.rows
    .map((row) => row[0])
    .filter((name): name is string => typeof name === "string")
    .sort((a, b) => a.localeCompare(b));
}

/**
 * 実行先のデータベースのテーブルとビューを取得する SQL。
 * MySQL は接続時に指定したデータベース（`DATABASE()`）のものだけを返す。
 * PostgreSQL はスキーマごとに返す。システム用のスキーマは除く。
 */
export function listTablesSql(dialect: Dialect): string {
  return dialect === "mysql"
    ? "SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME"
    : "SELECT table_schema, table_name, table_type FROM information_schema.tables" +
        " WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name";
}

/** テーブルまたはビュー。MySQL では `schema` は空。 */
export interface TableEntry {
  schema: string;
  name: string;
  view: boolean;
}

/** `listTablesSql` の結果を読み取る。名前が文字列でない行は除く。 */
export function tableEntries(result: QueryResult, dialect: Dialect): TableEntry[] {
  return result.rows.flatMap((row) => {
    const [schema, name, type] = dialect === "mysql" ? ["", row[0], row[1]] : row;
    if (typeof schema !== "string" || typeof name !== "string") return [];
    return [{ schema, name, view: typeof type === "string" && type.includes("VIEW") }];
  });
}

/**
 * 実行先のデータベースの関数とプロシージャを取得する SQL。対象は `listTablesSql` と同じ。
 * PostgreSQL は同じ名前で引数の違うもの（オーバーロード）を見分けるため、入力の引数の型の並びも取る
 * （引数の名前は含めない。定義を取るときに、この並びで `to_regprocedure` に渡すため）。
 * 集約関数・ウィンドウ関数と、拡張機能（pgcrypto など）が入れたものは除く。`prokind` は PostgreSQL 11 以降。
 */
export function listRoutinesSql(dialect: Dialect): string {
  return dialect === "mysql"
    ? "SELECT ROUTINE_NAME, ROUTINE_TYPE FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE() ORDER BY ROUTINE_NAME"
    : "SELECT n.nspname, p.proname, p.prokind::text, oidvectortypes(p.proargtypes)" +
        " FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace" +
        " WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.prokind IN ('f', 'p')" +
        " AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')" +
        " ORDER BY n.nspname, p.proname, 4";
}

/** 関数またはプロシージャ。MySQL では `schema` と `args` は空。`args` は PostgreSQL の引数の型（オーバーロードを見分ける）。 */
export interface RoutineEntry {
  schema: string;
  name: string;
  kind: "function" | "procedure";
  args: string;
}

/** `listRoutinesSql` の結果を読み取る。名前が文字列でない行は除く。 */
export function routineEntries(result: QueryResult, dialect: Dialect): RoutineEntry[] {
  return result.rows.flatMap((row) => {
    const [schema, name, type, args] = dialect === "mysql" ? ["", row[0], row[1], ""] : row;
    if (typeof schema !== "string" || typeof name !== "string") return [];
    const kind = type === "PROCEDURE" || type === "p" ? "procedure" : "function";
    return [{ schema, name, kind, args: typeof args === "string" ? args : "" }];
  });
}

/** 関数・プロシージャの表示名。PostgreSQL は引数の型を付ける（同じ名前のものを見分けられるように）。 */
export function routineLabel(r: RoutineEntry): string {
  return r.schema ? `${r.name}(${r.args})` : r.name;
}

/** 関数・プロシージャの完全な名前（PostgreSQL はスキーマと引数の型付き）。 */
export function routineFullName(r: RoutineEntry): string {
  return r.schema ? `${r.schema}.${routineLabel(r)}` : r.name;
}

/** スキーマごとのテーブル（ビューを含む）と関数・プロシージャ。MySQL では `schema` が空のグループが 1 つだけになる。 */
export interface SchemaGroup {
  schema: string;
  tables: TableEntry[];
  routines: RoutineEntry[];
}

/** テーブルと関数・プロシージャをスキーマごとにまとめる。スキーマはその名前の順に並べる。 */
export function groupBySchema(tables: TableEntry[], routines: RoutineEntry[]): SchemaGroup[] {
  const groups = new Map<string, SchemaGroup>();
  const groupOf = (schema: string) => {
    let g = groups.get(schema);
    if (!g) groups.set(schema, (g = { schema, tables: [], routines: [] }));
    return g;
  };
  for (const t of tables) groupOf(t.schema).tables.push(t);
  for (const r of routines) groupOf(r.schema).routines.push(r);
  return [...groups.values()].sort((a, b) => (a.schema < b.schema ? -1 : a.schema > b.schema ? 1 : 0));
}

/**
 * 実行先のデータベースのカラムを取得する SQL（SQL エディタの補完に使う）。
 * 対象は `listTablesSql` と同じ（MySQL は `DATABASE()`、PostgreSQL はシステム用を除くスキーマ）。
 */
export function listColumnsSql(dialect: Dialect): string {
  return dialect === "mysql"
    ? "SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS" +
        " WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION"
    : "SELECT table_schema, table_name, column_name, data_type FROM information_schema.columns" +
        " WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_schema, table_name, ordinal_position";
}

/** テーブル（またはビュー）のカラム。MySQL では `schema` は空。 */
export interface ColumnEntry {
  schema: string;
  table: string;
  name: string;
  /** データ型（`varchar` など）。分からなければ空。 */
  type: string;
}

/** `listColumnsSql` の結果を読み取る。名前が文字列でない行は除く。 */
export function columnEntries(result: QueryResult, dialect: Dialect): ColumnEntry[] {
  return result.rows.flatMap((row) => {
    const [schema, table, name, type] = dialect === "mysql" ? ["", ...row] : row;
    if (typeof schema !== "string" || typeof table !== "string" || typeof name !== "string") return [];
    return [{ schema, table, name, type: typeof type === "string" ? type : "" }];
  });
}

/** 識別子を引用符で囲む。中の引用符は 2 つ重ねる。 */
export function quoteIdentifier(name: string, dialect: Dialect): string {
  const q = dialect === "mysql" ? "`" : '"';
  return q + name.split(q).join(q + q) + q;
}

/**
 * 文字列のリテラル。テーブル名などを SQL に埋め込むのに使う。
 * MySQL は `'` を重ね、`\` もエスケープする（NO_BACKSLASH_ESCAPES のときは `\` が 2 つになり一致しないだけで、文字列の外には出ない）。
 * PostgreSQL はドル引用符を使う（standard_conforming_strings の設定によらず、中身をそのまま扱える）。
 */
export function quoteLiteral(value: string, dialect: Dialect): string {
  if (dialect === "mysql") return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
  // 閉じのタグが中身の途中に現れないタグを選ぶ
  let tag = "$n$";
  while ((value + tag).indexOf(tag) !== value.length) tag = `${tag.slice(0, -1)}n$`;
  return `${tag}${value}${tag}`;
}

/** 結果の値を文字列にする（NULL は空）。一覧や定義の結果の読み取りに使う。 */
export const str = (v: CellValue | undefined): string =>
  typeof v === "string" ? v : v === null || v === undefined ? "" : String(v);
/** 結果の値を文字列にする（NULL は null のまま）。 */
export const strOrNull = (v: CellValue | undefined): string | null => (v === null || v === undefined ? null : str(v));
/** テーブルをダブルクリックしたときにエディタへ入れる SQL。 */
export function selectTableSql(table: TableEntry, dialect: Dialect): string {
  const schema = table.schema ? `${quoteIdentifier(table.schema, dialect)}.` : "";
  return `SELECT * FROM ${schema}${quoteIdentifier(table.name, dialect)} LIMIT 100;`;
}
