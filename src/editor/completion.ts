import { MySQL, PostgreSQL, sql, type SQLNamespace } from "@codemirror/lang-sql";
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import type { ColumnEntry } from "@/lib/catalog";
import { statementAt, type Dialect } from "@/lib/sql";

/**
 * SQL エディタの補完。
 * - キーワード: 接続先のエンジン（MySQL / PostgreSQL）のもの。大文字で出す
 * - テーブル名と `テーブル.` / `別名.` のあとのカラム名: @codemirror/lang-sql の補完に、実行先のデータベースのカラムの一覧を渡す
 * - 修飾のないカラム名: lang-sql は出さないので、今の文に出てくるテーブルのカラムを自分で出す（`columnCompletion`）
 */

/** 補完の候補 1 つ（@codemirror/autocomplete の Completion のうち使うもの）。 */
interface Option {
  label: string;
  type: string;
  detail?: string;
}

/** @codemirror/autocomplete の CompletionContext のうち使うもの。 */
interface Context {
  state: EditorState;
  pos: number;
  explicit: boolean;
  matchBefore(expr: RegExp): { from: number; to: number; text: string } | null;
}

/** PostgreSQL でスキーマを書かずに使えるスキーマ（search_path の既定）。 */
const DEFAULT_SCHEMA = "public";

const columnOption = (c: ColumnEntry, detail = c.type): Option => ({ label: c.name, type: "property", detail });

/**
 * lang-sql に渡すスキーマ。MySQL は `テーブル → カラム`、PostgreSQL は `スキーマ → テーブル → カラム`。
 * テーブル名だけでなく、`テーブル.` のあとにカラム名を出すのに使われる。
 */
export function completionSchema(columns: ColumnEntry[]): SQLNamespace {
  const schemas: Record<string, Record<string, Option[]>> = {};
  for (const c of columns) {
    const tables = (schemas[c.schema] ??= {});
    (tables[c.table] ??= []).push(columnOption(c));
  }
  // MySQL はスキーマがない（すべて空のスキーマに入っている）
  const keys = Object.keys(schemas);
  if (keys.length === 1 && keys[0] === "") return schemas[""];
  return schemas;
}

/** 識別子 1 つ（`` `...` ``、`"..."`、引用符なし）。 */
const IDENT = String.raw`(?:\x60(?:[^\x60]|\x60\x60)+\x60|"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
/** 識別子か、`スキーマ.テーブル` のように点でつないだ 2 つの識別子。 */
const QUALIFIED = new RegExp(String.raw`(${IDENT})(?:\s*\.\s*(${IDENT}))?`, "g");

function unquote(name: string): string {
  const q = name[0];
  if (q === "`" || q === '"') return name.slice(1, -1).split(q + q).join(q);
  return name;
}

/** カラムを、テーブルごと（キーは `スキーマ\nテーブル`）と、テーブル名ごとのスキーマに分けた索引。 */
export interface ColumnIndex {
  byTable: Map<string, ColumnEntry[]>;
  schemasOf: Map<string, string[]>;
}

/** カラムの索引を作る。カラムは数万になることがあるので、補完のたびではなく、カラムの一覧ごとに 1 回だけ作る。 */
export function indexColumns(columns: ColumnEntry[]): ColumnIndex {
  const byTable = new Map<string, ColumnEntry[]>();
  const schemasOf = new Map<string, string[]>();
  for (const c of columns) {
    const key = `${c.schema}\n${c.table}`;
    const list = byTable.get(key);
    if (list) list.push(c);
    else byTable.set(key, [c]);
    const schemas = schemasOf.get(c.table) ?? [];
    if (!schemas.includes(c.schema)) schemas.push(c.schema);
    schemasOf.set(c.table, schemas);
  }
  return { byTable, schemasOf };
}

/**
 * 文の中に出てくるテーブルのカラム。修飾のないカラム名の候補に使う。
 * 文を構文解析する代わりに、名前がテーブル名と同じ識別子を「出てくるテーブル」とみなす
 * （FROM・JOIN・カンマ区切り・サブクエリのどれでも拾える。テーブルと同じ名前のカラムがあると、そのテーブルも拾う）。
 * PostgreSQL でスキーマを書いていないテーブルは、public のものを優先し、なければどのスキーマのものでも使う。
 * 同じ名前のカラムが複数のテーブルにあれば、1 つにまとめて出す。
 */
export function columnsInStatement(statement: string, { byTable, schemasOf }: ColumnIndex): Option[] {

  const found = new Set<string>();
  for (const m of statement.matchAll(QUALIFIED)) {
    const [first, second] = [unquote(m[1]), m[2] === undefined ? undefined : unquote(m[2])];
    if (second !== undefined && byTable.has(`${first}\n${second}`)) {
      found.add(`${first}\n${second}`);
      continue;
    }
    // `別名.カラム` や `テーブル.カラム` は、前の識別子をテーブル名として見る
    const schemas = schemasOf.get(first);
    if (!schemas) continue;
    const schema = schemas.includes("") ? "" : schemas.includes(DEFAULT_SCHEMA) ? DEFAULT_SCHEMA : schemas[0];
    found.add(`${schema}\n${first}`);
  }

  const options = new Map<string, Option>();
  for (const key of found) {
    for (const c of byTable.get(key) ?? []) {
      const prev = options.get(c.name);
      // 複数のテーブルにあるカラムは、どのテーブルのものかを書かずに 1 つにまとめる
      options.set(c.name, prev ? { ...prev, detail: undefined } : columnOption(c, `${c.type} (${c.table})`.trim()));
    }
  }
  return [...options.values()];
}

/** 文字列やコメントの中では補完しない（lang-sql の構文木のノード名）。 */
const NO_COMPLETION_NODES = new Set(["String", "LineComment", "BlockComment", "QuotedIdentifier"]);

/** 修飾のないカラム名の補完。今の文に出てくるテーブルのカラムを出す。 */
function columnCompletion(dialect: Dialect, columns: ColumnEntry[]) {
  const index = indexColumns(columns);
  return (context: Context) => {
    const word = context.matchBefore(/[\w$]+/);
    if (!word && !context.explicit) return null;
    const from = word?.from ?? context.pos;
    // `テーブル.` のあとは lang-sql が出す
    if (context.state.sliceDoc(from - 1, from) === ".") return null;
    if (NO_COMPLETION_NODES.has(syntaxTree(context.state).resolveInner(context.pos, -1).name)) return null;
    const doc = context.state.doc.toString();
    const range = statementAt(doc, context.pos, dialect);
    if (!range) return null;
    const options = columnsInStatement(doc.slice(range.from, range.to), index);
    return options.length > 0 ? { from, options, validFor: /^[\w$]*$/ } : null;
  };
}

/**
 * エディタの SQL の言語設定（色分けと補完）。
 * `dialect` が空（接続先のエンジンが未設定）なら標準 SQL のキーワードだけ、`columns` が null（未取得）ならキーワードだけを補完する。
 */
export function sqlLanguage(dialect: Dialect | "", columns: ColumnEntry[] | null): Extension {
  if (!dialect) return sql({ upperCaseKeywords: true });
  const config = {
    dialect: dialect === "mysql" ? MySQL : PostgreSQL,
    upperCaseKeywords: true,
    ...(dialect === "postgresql" ? { defaultSchema: DEFAULT_SCHEMA } : {}),
  };
  if (!columns || columns.length === 0) return sql(config);
  const autocomplete = columnCompletion(dialect, columns);
  return [
    sql({ ...config, schema: completionSchema(columns) }),
    // 補完の関数（と中のカラムの索引）は 1 回だけ作る。languageData の関数はエディタの操作のたびに呼ばれる
    EditorState.languageData.of(() => [{ autocomplete }]),
  ];
}
