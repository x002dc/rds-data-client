import { describe, expect, it } from "vitest";
import type { QueryResult } from "./api";
import {
  changeCount,
  changedValue,
  emptyChanges,
  parseEditableSelect,
  parseTableColumns,
  planStatements,
  resolveEditTarget,
  setCellChange,
  tableColumnsSql,
  type EditTarget,
  type TableColumn,
} from "./gridEdit";

const result = (rows: QueryResult["rows"], columns: string[] = []): QueryResult => ({
  columns,
  rows,
  numberOfRecordsUpdated: 0,
  elapsedMs: 1,
});

describe("parseEditableSelect", () => {
  it("1 つのテーブルからの SELECT を読む", () => {
    expect(parseEditableSelect("SELECT * FROM users WHERE id > 1 ORDER BY id LIMIT 100;", "mysql")).toEqual({
      tableSql: "users",
      schema: null,
      table: "users",
      items: [{ kind: "all" }],
    });
    expect(parseEditableSelect("select u.id, u.name AS n, `e`, count(*) + 1 x from app.users u", "mysql")).toEqual({
      tableSql: "app.users",
      schema: "app",
      table: "users",
      items: [
        { kind: "column", name: "id" },
        { kind: "column", name: "name" },
        { kind: "column", name: "e" },
        { kind: "expression" },
      ],
    });
  });

  it("PostgreSQL は引用符なしの名前を小文字にし、`\"...\"` を識別子として読む", () => {
    expect(parseEditableSelect('SELECT Id, "Name", t.* FROM public."Users" AS t', "postgresql")).toEqual({
      tableSql: 'public."Users"',
      schema: "public",
      table: "Users",
      items: [{ kind: "column", name: "id" }, { kind: "column", name: "Name" }, { kind: "all" }],
    });
  });

  it("値になる語やサブクエリは式として扱う", () => {
    const select = parseEditableSelect("SELECT user, (id), (SELECT 1) FROM t", "postgresql");
    expect("items" in select && select.items).toEqual([
      { kind: "expression" },
      { kind: "expression" },
      { kind: "expression" },
    ]);
  });

  it("MySQL の `\"...\"` は文字列なので、列ではなく式として扱う", () => {
    const select = parseEditableSelect('SELECT "name", id FROM t', "mysql");
    expect("items" in select && select.items).toEqual([{ kind: "expression" }, { kind: "column", name: "id" }]);
  });

  it.each([
    "SELECT * FROM a JOIN b ON a.id = b.id",
    "SELECT * FROM a, b",
    "SELECT DISTINCT id FROM a",
    "SELECT id, count(*) FROM a GROUP BY id",
    "SELECT id FROM a UNION SELECT id FROM b",
    "WITH x AS (SELECT 1) SELECT * FROM x",
    "SELECT * FROM (SELECT * FROM a) s",
    "SELECT 1",
    "SELECT * FROM a; SELECT * FROM b",
    "UPDATE a SET x = 1 WHERE id = 1",
    "SELECT * FROM a PARTITION (p0)",
    "SELECT * INTO b FROM a",
  ])("編集できない: %s", (sql) => {
    expect(parseEditableSelect(sql, "mysql")).toHaveProperty("reason");
    expect(parseEditableSelect(sql, "postgresql")).toHaveProperty("reason");
  });

  it.each<[string, "mysql" | "postgresql"]>([
    // MySQL は既定では \' を文字列の中の引用符とみなすが、NO_BACKSLASH_ESCAPES のときは文字列が終わり UNION が文になる
    ["SELECT * FROM a WHERE p = 'C:\\' UNION ALL SELECT * FROM b WHERE 'x' = ''", "mysql"],
    // PostgreSQL は逆に、既定では UNION が文字列の中だが、standard_conforming_strings が off のときは
    // \' が文字列の中の引用符になって文字列の区切りがずれ、UNION が文になる
    ["SELECT * FROM a WHERE p = 'x\\' AND q = ' UNION ALL SELECT * FROM b WHERE 'y' = ''", "postgresql"],
  ])("DB の設定によって解釈が変わる SQL は編集できない: %s (%s)", (sql, dialect) => {
    expect(parseEditableSelect(sql, dialect)).toEqual({ reason: "DB の設定によって解釈が変わる SQL の結果は編集できません" });
  });

  it("サブクエリの中の JOIN は、外側の SELECT の判定に関係しない", () => {
    expect(
      parseEditableSelect("SELECT * FROM a WHERE id IN (SELECT a_id FROM b JOIN c ON b.id = c.id)", "mysql"),
    ).toHaveProperty("tableSql", "a");
  });
});

describe("tableColumnsSql", () => {
  it("MySQL はデータベースの指定がなければ DATABASE() から探す", () => {
    const select = parseEditableSelect("SELECT * FROM `it's`", "mysql");
    if ("reason" in select) throw new Error(select.reason);
    expect(tableColumnsSql(select, "mysql")).toContain("c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'it''s'");
  });

  it("PostgreSQL は書かれたままの参照を to_regclass で解決する", () => {
    const select = parseEditableSelect('SELECT * FROM public."Users"', "postgresql");
    if ("reason" in select) throw new Error(select.reason);
    expect(tableColumnsSql(select, "postgresql")).toContain('to_regclass($n$public."Users"$n$)');
  });

  it("PostgreSQL の変換に使う型は、長さの修飾のない型の名前（char(n) を 1 文字に切り詰めないように）", () => {
    const select = parseEditableSelect("SELECT * FROM t", "postgresql");
    if ("reason" in select) throw new Error(select.reason);
    const sql = tableColumnsSql(select, "postgresql");
    expect(sql).toContain("format('%I.%I', tn.nspname, t.typname)");
    expect(sql).not.toContain("format_type");
    // 編集できない型（配列・bytea）は、型の名前の書き方に頼らず DB で判定する
    // bytea を元にしたドメイン（ドメインの上のドメインも）は、元の型をたどって判定する
    expect(sql).toContain("t.typcategory <> 'A' AND NOT EXISTS (WITH RECURSIVE b(oid, base)");
    expect(sql).toContain("JOIN b ON p.oid = b.base) SELECT 1 FROM b WHERE b.oid = 'pg_catalog.bytea'::regtype)");
    // 生成列は編集できない
    expect(sql).toContain("AND a.attgenerated = ''");
  });
});

describe("parseTableColumns", () => {
  it("MySQL の主キーと編集できない型を読む", () => {
    expect(
      parseTableColumns(
        result([
          ["id", "int", "PRI", "BASE TABLE", "int", "auto_increment"],
          ["big", "bigint", "PRI", "BASE TABLE", "bigint unsigned", ""],
          ["price", "decimal", "", "BASE TABLE", "decimal(20,4) unsigned zerofill", ""],
          ["photo", "blob", "", "BASE TABLE", "blob", ""],
          ["total", "int", "", "BASE TABLE", "int", "VIRTUAL GENERATED"],
        ]),
        "mysql",
      ),
    ).toEqual([
      // 数値の主キーは WHERE で列の型に変換して比べる（文字列との比較は double になり、大きな値で別の行にも一致するため）
      { name: "id", castType: "SIGNED", primaryKey: true, editable: true },
      { name: "big", castType: "UNSIGNED", primaryKey: true, editable: true },
      { name: "price", castType: "DECIMAL(20,4)", primaryKey: false, editable: true },
      { name: "photo", castType: "", primaryKey: false, editable: false },
      // 生成列には書き込めない
      { name: "total", castType: "SIGNED", primaryKey: false, editable: false },
    ]);
    expect(parseTableColumns(result([["id", "int", "", "VIEW", "int", ""]]), "mysql")).toHaveProperty("reason");
    expect(parseTableColumns(result([]), "mysql")).toHaveProperty("reason");
  });

  it("PostgreSQL の型・配列・ビューを読む", () => {
    expect(
      parseTableColumns(
        result([
          ["id", "pg_catalog.int4", true, true, "r"],
          ["tags", "pg_catalog._text", false, false, "r"],
          ["data", "pg_catalog.bytea", false, false, "r"],
        ]),
        "postgresql",
      ),
    ).toEqual([
      { name: "id", castType: "pg_catalog.int4", primaryKey: true, editable: true },
      { name: "tags", castType: "pg_catalog._text", primaryKey: false, editable: false },
      { name: "data", castType: "pg_catalog.bytea", primaryKey: false, editable: false },
    ]);
    expect(parseTableColumns(result([["id", "pg_catalog.int4", false, true, "v"]]), "postgresql")).toHaveProperty("reason");
  });
});

const col = (name: string, primaryKey = false, editable = true, castType = "text"): TableColumn => ({
  name,
  castType,
  primaryKey,
  editable,
});

describe("resolveEditTarget", () => {
  const id = col("id", true, true, "integer");
  const name = col("name");
  const photo = col("photo", false, false);
  const select = (sql: string, dialect: "mysql" | "postgresql" = "mysql") => {
    const s = parseEditableSelect(sql, dialect);
    if ("reason" in s) throw new Error(s.reason);
    return s;
  };

  it("* を展開し、位置で対応付ける", () => {
    expect(resolveEditTarget(select("SELECT *, upper(name) FROM t"), [id, name, photo], 4, "mysql")).toEqual({
      tableSql: "t",
      columns: [id, name, null, null],
      keys: [{ index: 0, column: id }],
    });
  });

  it("MySQL の列名は大文字と小文字を区別しない。同じ列の 2 回目は読み取り専用", () => {
    expect(resolveEditTarget(select("SELECT NAME, ID, name FROM t"), [id, name], 3, "mysql")).toEqual({
      tableSql: "t",
      columns: [name, id, null],
      keys: [{ index: 1, column: id }],
    });
  });

  it("主キーがない・結果にない・バイナリなら編集できない", () => {
    expect(resolveEditTarget(select("SELECT * FROM t"), [name], 1, "mysql")).toHaveProperty("reason");
    expect(resolveEditTarget(select("SELECT name FROM t"), [id, name], 1, "mysql")).toEqual({
      reason: "主キーの列（id）が結果にないため編集できません",
    });
    expect(resolveEditTarget(select("SELECT * FROM t"), [col("k", true, false), name], 2, "mysql")).toHaveProperty(
      "reason",
    );
  });

  it("PostgreSQL の列名は大文字と小文字を区別する", () => {
    const upper = col("Name");
    expect(resolveEditTarget(select('SELECT "Name", name, id FROM t', "postgresql"), [upper, name, id], 3, "postgresql")).toEqual({
      tableSql: "t",
      columns: [upper, name, id],
      keys: [{ index: 2, column: id }],
    });
    // 引用符なしの NAME は name になり、"Name" とは一致しない
    expect(resolveEditTarget(select("SELECT NAME, id FROM t", "postgresql"), [upper, id], 2, "postgresql")).toEqual({
      tableSql: "t",
      columns: [null, id],
      keys: [{ index: 1, column: id }],
    });
  });

  it("結果の列の数が合わなければ編集できない", () => {
    expect(resolveEditTarget(select("SELECT * FROM t"), [id, name], 3, "mysql")).toHaveProperty("reason");
  });
});

describe("changedValue", () => {
  it("元の値と同じなら変更にしない", () => {
    expect(changedValue("a", "a")).toBeNull();
    expect(changedValue(1, "1")).toBeNull();
    expect(changedValue(null, null)).toBeNull();
    expect(changedValue(1, "2")).toEqual({ value: "2" });
    expect(changedValue("a", null)).toEqual({ value: null });
    expect(changedValue(null, "")).toEqual({ value: "" });
  });
});

describe("setCellChange", () => {
  it("元の値に戻したら変更から消し、変更のなくなった行も消す", () => {
    const changes = emptyChanges();
    setCellChange(changes, 0, 1, "a", "b");
    setCellChange(changes, 0, 2, 1, "2");
    expect(changes.updates).toEqual({ 0: { 1: "b", 2: "2" } });
    setCellChange(changes, 0, 1, "a", "a");
    expect(changes.updates).toEqual({ 0: { 2: "2" } });
    setCellChange(changes, 0, 2, 1, "1");
    expect(changes.updates).toEqual({});
    expect(changeCount(changes)).toBe(0);
  });
});

describe("planStatements", () => {
  const id = col("id", true, true, "integer");
  const name = col("name", false, true, "character varying");
  const target: EditTarget = { tableSql: "users", columns: [id, name], keys: [{ index: 0, column: id }] };
  const rows = result([
    [1, "a"],
    [2, "b"],
    [3, "c"],
  ]);

  it("DELETE → UPDATE → INSERT の順に、値をパラメーターで渡す文を組み立てる（MySQL）", () => {
    const changes = emptyChanges();
    changes.updates[0] = { 1: "it's" };
    changes.updates[1] = { 1: "x" };
    changes.deleted[1] = true;
    changes.deleted[2] = true;
    changes.inserts.push({ 0: "10", 1: null }, {});
    expect(changeCount(changes)).toBe(5);
    // MySQL は WHERE の主キーの比較だけ型を変換する（SET や VALUES は変換しない）
    const mysqlTarget: EditTarget = {
      tableSql: "users",
      columns: [col("id", true, true, "SIGNED"), col("name", false, true, "")],
      keys: [{ index: 0, column: col("id", true, true, "SIGNED") }],
    };
    expect(planStatements(mysqlTarget, rows, changes, "mysql")).toEqual([
      {
        sql: "DELETE FROM users WHERE `id` = CAST(:p1 AS SIGNED)",
        parameters: [{ name: "p1", value: "2" }],
        preview: "DELETE FROM users WHERE `id` = '2'",
        expectOneRow: true,
      },
      {
        sql: "DELETE FROM users WHERE `id` = CAST(:p1 AS SIGNED)",
        parameters: [{ name: "p1", value: "3" }],
        preview: "DELETE FROM users WHERE `id` = '3'",
        expectOneRow: true,
      },
      {
        sql: "UPDATE users SET `name` = :p1 WHERE `id` = CAST(:p2 AS SIGNED)",
        parameters: [
          { name: "p1", value: "it's" },
          { name: "p2", value: "1" },
        ],
        preview: "UPDATE users SET `name` = 'it''s' WHERE `id` = '1'",
        // MySQL は値が変わらない行を数えないので、0 件なら行があるかを別に確かめる
        expectOneRow: false,
        existsCheck: {
          sql: "SELECT 1 FROM users WHERE `id` = CAST(:p1 AS SIGNED) FOR UPDATE",
          parameters: [{ name: "p1", value: "1" }],
        },
      },
      {
        sql: "INSERT INTO users (`id`, `name`) VALUES (:p1, :p2)",
        parameters: [
          { name: "p1", value: "10" },
          { name: "p2", value: null },
        ],
        preview: "INSERT INTO users (`id`, `name`) VALUES ('10', NULL)",
        expectOneRow: true,
      },
      { sql: "INSERT INTO users () VALUES ()", parameters: [], preview: "INSERT INTO users () VALUES ()", expectOneRow: true },
    ]);
  });

  it("PostgreSQL はパラメーターを列の型に変換する。主キーを変えても WHERE は元の値", () => {
    const changes = emptyChanges();
    changes.updates[2] = { 0: "30" };
    changes.inserts.push({});
    expect(planStatements(target, rows, changes, "postgresql")).toEqual([
      {
        sql: 'UPDATE users SET "id" = CAST(:p1 AS integer) WHERE "id" = CAST(:p2 AS integer)',
        parameters: [
          { name: "p1", value: "30" },
          { name: "p2", value: "3" },
        ],
        preview: `UPDATE users SET "id" = '30' WHERE "id" = '3'`,
        expectOneRow: true,
      },
      { sql: "INSERT INTO users DEFAULT VALUES", parameters: [], preview: "INSERT INTO users DEFAULT VALUES", expectOneRow: true },
    ]);
  });

  it("複合主キーは、すべての主キーの列を AND でつないで行を特定する", () => {
    const tenant = col("tenant", true, true, "text");
    const composite: EditTarget = {
      tableSql: "t",
      columns: [tenant, id, name],
      keys: [
        { index: 0, column: tenant },
        { index: 1, column: id },
      ],
    };
    const changes = emptyChanges();
    changes.updates[0] = { 2: "x" };
    changes.deleted[1] = true;
    const statements = planStatements(
      composite,
      result([
        ["a", 1, "p"],
        ["b", 2, "q"],
      ]),
      changes,
      "postgresql",
    );
    expect(statements.map((s) => [s.sql, s.parameters])).toEqual([
      [
        'DELETE FROM t WHERE "tenant" = CAST(:p1 AS text) AND "id" = CAST(:p2 AS integer)',
        [
          { name: "p1", value: "b" },
          { name: "p2", value: "2" },
        ],
      ],
      [
        'UPDATE t SET "name" = CAST(:p1 AS character varying) WHERE "tenant" = CAST(:p2 AS text) AND "id" = CAST(:p3 AS integer)',
        [
          { name: "p1", value: "x" },
          { name: "p2", value: "a" },
          { name: "p3", value: "1" },
        ],
      ],
    ]);
  });
});
