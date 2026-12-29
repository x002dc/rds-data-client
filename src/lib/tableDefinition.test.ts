import { describe, expect, it } from "vitest";
import type { QueryResult } from "./api";
import { definitionQueries, parseDefinition } from "./tableDefinition";

const result = (rows: QueryResult["rows"]): QueryResult => ({ columns: [], rows, numberOfRecordsUpdated: 0, elapsedMs: 0 });

describe("definitionQueries", () => {
  it("MySQL はテーブル名をリテラルと識別子で埋め込む", () => {
    const q = definitionQueries({ schema: "", name: "o'rders", view: false }, "mysql");
    expect(Object.keys(q)).toEqual(["columns", "indexes", "foreignKeys", "ddl"]);
    expect(q.columns).toContain("TABLE_NAME = 'o''rders'");
    expect(q.ddl).toBe("SHOW CREATE TABLE `o'rders`");
  });

  it("PostgreSQL はスキーマとテーブル名でテーブルを探す", () => {
    const q = definitionQueries({ schema: "public", name: "users", view: false }, "postgresql");
    expect(Object.keys(q)).toEqual(["relation", "columns", "indexes", "foreignKeys", "constraints"]);
    expect(q.columns).toContain("n.nspname = $n$public$n$ AND c.relname = $n$users$n$");
  });
});

describe("parseDefinition（MySQL）", () => {
  const table = { schema: "", name: "orders", view: false };
  const results = {
    columns: result([
      ["id", "bigint unsigned", "NO", null, "PRI", "auto_increment", ""],
      ["user_id", "bigint unsigned", "NO", null, "MUL", "", "注文者"],
      ["note", "varchar(255)", "YES", "", "", "", ""],
    ]),
    indexes: result([
      ["PRIMARY", 0, "id", "BTREE"],
      ["idx_user", 1, "user_id", "BTREE"],
    ]),
    foreignKeys: result([
      ["fk_user", "user_id", "app", "users", "id", "RESTRICT", "CASCADE", "app"],
      ["fk_other", "user_id", "other", "accounts", "id", "NO ACTION", "NO ACTION", "app"],
    ]),
    ddl: result([["orders", "CREATE TABLE `orders` (...)"]]),
  };

  it("カラム・インデックス・外部キー・CREATE 文を読み取る", () => {
    const d = parseDefinition(table, "mysql", results);
    expect(d?.columns[0]).toEqual({
      name: "id",
      type: "bigint unsigned",
      nullable: false,
      default: null,
      primaryKey: true,
      extra: "auto_increment",
      comment: "",
    });
    // 空文字の既定値は「なし」と区別する
    expect(d?.columns[2]).toMatchObject({ nullable: true, default: "" });
    expect(d?.indexes).toEqual([
      { name: "PRIMARY", columns: "id", unique: true, primary: true, method: "BTREE" },
      { name: "idx_user", columns: "user_id", unique: false, primary: false, method: "BTREE" },
    ]);
    expect(d?.foreignKeys.map((f) => f.refTable)).toEqual(["users", "other.accounts"]);
    expect(d?.foreignKeys[0]).toMatchObject({ onUpdate: "RESTRICT", onDelete: "CASCADE" });
    expect(d?.ddl).toBe("CREATE TABLE `orders` (...)");
    expect(d?.ddlNote).toBeNull();
  });

  it("カラムも CREATE 文もなければ、見つからなかったとして null を返す", () => {
    const empty = { columns: result([]), indexes: result([]), foreignKeys: result([]), ddl: result([]) };
    expect(parseDefinition(table, "mysql", empty)).toBeNull();
  });
});

describe("parseDefinition（PostgreSQL）", () => {
  const table = { schema: "public", name: "orders", view: false };
  const results = {
    relation: result([["r", null, "注文"]]),
    columns: result([
      ["id", "bigint", false, null, true, "a", null],
      ["user_id", "bigint", false, null, false, "", "注文者"],
      ["status", "text", true, "'new'::text", false, "", null],
    ]),
    indexes: result([
      ["orders_pkey", true, true, "btree", "id", "CREATE UNIQUE INDEX orders_pkey ON public.orders USING btree (id)", true],
      ["idx_user", false, false, "btree", "user_id", "CREATE INDEX idx_user ON public.orders USING btree (user_id)", false],
    ]),
    foreignKeys: result([["orders_user_id_fkey", "user_id", "users", "id", "a", "c"]]),
    constraints: result([
      ["orders_pkey", "PRIMARY KEY (id)"],
      ["orders_user_id_fkey", "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"],
    ]),
  };

  it("カラム・インデックス・外部キーを読み取る", () => {
    const d = parseDefinition(table, "postgresql", results);
    expect(d?.columns[0]).toMatchObject({ primaryKey: true, nullable: false, extra: "GENERATED ALWAYS AS IDENTITY" });
    expect(d?.columns[2]).toMatchObject({ nullable: true, default: "'new'::text" });
    expect(d?.indexes[0]).toEqual({ name: "orders_pkey", columns: "id", unique: true, primary: true, method: "btree" });
    expect(d?.foreignKeys[0]).toMatchObject({ refTable: "users", onUpdate: "NO ACTION", onDelete: "CASCADE" });
  });

  it("CREATE 文をカタログから組み立て、制約のためのインデックスは CREATE INDEX にしない", () => {
    const d = parseDefinition(table, "postgresql", results);
    expect(d?.ddl).toBe(
      [
        'CREATE TABLE "public"."orders" (',
        '    "id" bigint GENERATED ALWAYS AS IDENTITY,',
        '    "user_id" bigint NOT NULL,',
        `    "status" text DEFAULT 'new'::text,`,
        '    CONSTRAINT "orders_pkey" PRIMARY KEY (id),',
        '    CONSTRAINT "orders_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
        ");",
        "CREATE INDEX idx_user ON public.orders USING btree (user_id);",
        `COMMENT ON TABLE "public"."orders" IS '注文';`,
        `COMMENT ON COLUMN "public"."orders"."user_id" IS '注文者';`,
      ].join("\n"),
    );
    expect(d?.ddlNote).toBe("postgresDdlNote");
  });

  it("ビューは CREATE VIEW にする", () => {
    const view = {
      ...results,
      relation: result([["v", " SELECT id\n   FROM orders;", null]]),
      indexes: result([]),
      constraints: result([]),
    };
    const d = parseDefinition({ ...table, name: "v_orders", view: true }, "postgresql", view);
    expect(d?.ddl.startsWith('CREATE VIEW "public"."v_orders" AS\nSELECT id\n   FROM orders;')).toBe(true);
  });

  it("テーブルが見つからなければ null を返す", () => {
    expect(parseDefinition(table, "postgresql", { ...results, relation: result([]) })).toBeNull();
  });
});
