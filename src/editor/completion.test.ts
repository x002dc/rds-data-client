import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import type { ColumnEntry } from "@/lib/catalog";
import { columnsInStatement, completionSchema, indexColumns, sqlLanguage } from "./completion";
import type { Dialect } from "@/lib/sql";

/** カラムの一覧から索引を作って、文の中のテーブルのカラムを出す。 */
const columnsOf = (statement: string, columns: ColumnEntry[]) => columnsInStatement(statement, indexColumns(columns));

const col = (table: string, name: string, type = "int", schema = ""): ColumnEntry => ({ schema, table, name, type });

const MYSQL_COLUMNS = [
  col("users", "id"),
  col("users", "name", "varchar"),
  col("orders", "id"),
  col("orders", "user_id"),
  col("order items", "qty"),
];

const labels = (options: { label: string }[]) => options.map((o) => o.label);

describe("completionSchema", () => {
  it("MySQL はテーブル → カラムにする", () => {
    const schema = completionSchema([col("users", "id"), col("users", "name", "varchar")]);
    expect(schema).toEqual({
      users: [
        { label: "id", type: "property", detail: "int" },
        { label: "name", type: "property", detail: "varchar" },
      ],
    });
  });

  it("PostgreSQL はスキーマ → テーブル → カラムにする", () => {
    const schema = completionSchema([col("users", "id", "integer", "public"), col("logs", "at", "timestamp", "audit")]);
    expect(schema).toEqual({
      public: { users: [{ label: "id", type: "property", detail: "integer" }] },
      audit: { logs: [{ label: "at", type: "property", detail: "timestamp" }] },
    });
  });
});

describe("columnsInStatement", () => {
  it("文に出てくるテーブルのカラムを出し、同じ名前のカラムは 1 つにまとめる", () => {
    const options = columnsOf("SELECT  FROM users u JOIN orders o ON o.user_id = u.id", MYSQL_COLUMNS);
    expect(labels(options)).toEqual(["id", "name", "user_id"]);
    expect(options.find((o) => o.label === "name")?.detail).toBe("varchar (users)");
    expect(options.find((o) => o.label === "id")?.detail).toBeUndefined();
  });

  it("カンマ区切りや引用符で囲んだテーブル名も拾う", () => {
    expect(labels(columnsOf("SELECT * FROM `order items`, users", MYSQL_COLUMNS))).toEqual(["qty", "id", "name"]);
  });

  it("テーブルが出てこなければ何も出さない", () => {
    expect(columnsOf("SELECT 1", MYSQL_COLUMNS)).toEqual([]);
  });

  it("PostgreSQL はスキーマを書いたらそのスキーマ、書かなければ public のテーブルを使う", () => {
    const columns = [col("users", "id", "integer", "public"), col("users", "legacy_id", "integer", "old")];
    expect(labels(columnsOf("SELECT  FROM users", columns))).toEqual(["id"]);
    expect(labels(columnsOf('SELECT  FROM "old".users', columns))).toEqual(["legacy_id"]);
  });

  it("PostgreSQL で public にないテーブルは、ほかのスキーマのものを使う", () => {
    const columns = [col("logs", "at", "timestamp", "audit")];
    expect(labels(columnsOf("SELECT  FROM logs", columns))).toEqual(["at"]);
  });
});

/** エディタの状態を作り、`|` の位置で補完したときの候補の名前を返す（Ctrl+Space で出したときと同じ）。 */
async function complete(doc: string, dialect: Dialect, columns: ColumnEntry[] | null, explicit = true) {
  const pos = doc.indexOf("|");
  const text = doc.replace("|", "");
  const state = EditorState.create({ doc: text, extensions: sqlLanguage(dialect, columns) });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const context = {
    state,
    pos,
    explicit,
    aborted: false,
    tokenBefore: () => null,
    addEventListener: () => {},
    matchBefore(expr: RegExp) {
      const line = state.doc.lineAt(pos);
      const before = line.text.slice(0, pos - line.from);
      const m = new RegExp(`(?:${expr.source})$`).exec(before);
      return m ? { from: pos - m[0].length, to: pos, text: m[0] } : null;
    },
  };
  const sources = state.languageDataAt<(c: typeof context) => unknown>("autocomplete", pos);
  const results = await Promise.all(sources.map((source) => source(context)));
  return results.flatMap((r) => (r && typeof r === "object" && "options" in r ? labels(r.options as { label: string }[]) : []));
}

describe("sqlLanguage", () => {
  it("キーワードを大文字で出す", async () => {
    expect(await complete("sel|", "mysql", null)).toContain("SELECT");
  });

  it("テーブル名を出す", async () => {
    expect(await complete("SELECT * FROM us|", "mysql", MYSQL_COLUMNS)).toContain("users");
  });

  it("`テーブル.` と `別名.` のあとに、そのテーブルのカラムを出す", async () => {
    expect(await complete("SELECT users.| FROM users", "mysql", MYSQL_COLUMNS)).toEqual(["id", "name"]);
    expect(await complete("SELECT o.| FROM orders o", "mysql", MYSQL_COLUMNS)).toEqual(["id", "user_id"]);
  });

  it("修飾のないカラム名は、今の文に出てくるテーブルのものを出す（ほかの文のテーブルは出さない）", async () => {
    const options = await complete("SELECT * FROM orders;\nSELECT na| FROM users", "mysql", MYSQL_COLUMNS);
    expect(options).toContain("name");
    expect(options).not.toContain("user_id");
  });

  it("文字列の中では、カラム名を出さない", async () => {
    expect(await complete("SELECT * FROM users WHERE name = 'na|'", "mysql", MYSQL_COLUMNS, false)).not.toContain("name");
  });

  it("PostgreSQL は public のテーブルをスキーマなしで出す", async () => {
    const columns = [col("users", "id", "integer", "public")];
    expect(await complete("SELECT * FROM us|", "postgresql", columns)).toContain("users");
  });
});
