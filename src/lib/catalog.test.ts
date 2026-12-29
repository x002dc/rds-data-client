import { describe, expect, it } from "vitest";
import type { QueryResult } from "./api";
import {
  columnEntries,
  databaseNames,
  groupBySchema,
  isSystemDatabase,
  visibleDatabases,
  databaseChoices,
  listDatabasesSql,
  listRoutinesSql,
  listTablesSql,
  quoteIdentifier,
  quoteLiteral,
  routineEntries,
  routineFullName,
  routineLabel,
  selectTableSql,
  tableEntries,
} from "./catalog";

const result = (rows: QueryResult["rows"]): QueryResult => ({
  columns: [],
  rows,
  numberOfRecordsUpdated: 0,
  elapsedMs: 0,
});

describe("データベースの一覧", () => {
  it("方言ごとに読み取りだけの SQL を使う", () => {
    expect(listDatabasesSql("mysql")).toBe("SHOW DATABASES");
    expect(listDatabasesSql("postgresql")).toMatch(/^SELECT datname FROM pg_database/);
  });

  it("名前の順に並べ、文字列でない値は除く", () => {
    expect(databaseNames(result([["sys"], [null], ["app"], ["admin"]]))).toEqual(["admin", "app", "sys"]);
  });

  it("システム用のデータベースを方言ごとに見分ける", () => {
    for (const name of ["information_schema", "mysql", "performance_schema", "sys"]) {
      expect(isSystemDatabase(name, "mysql")).toBe(true);
    }
    for (const name of ["template0", "template1", "rdsadmin"]) {
      expect(isSystemDatabase(name, "postgresql")).toBe(true);
    }
    expect(isSystemDatabase("app", "mysql")).toBe(false);
    expect(isSystemDatabase("postgres", "postgresql")).toBe(false);
    expect(isSystemDatabase("mysql", "postgresql")).toBe(false);
  });
});

describe("テーブルの一覧", () => {
  it("MySQL は接続中のデータベース、PostgreSQL はシステム以外のスキーマのものを取得する", () => {
    expect(listTablesSql("mysql")).toContain("TABLE_SCHEMA = DATABASE()");
    expect(listTablesSql("postgresql")).toContain("NOT IN ('pg_catalog', 'information_schema')");
  });

  it("MySQL の結果を読み取る", () => {
    const r = result([
      ["users", "BASE TABLE"],
      ["active_users", "VIEW"],
      [null, "BASE TABLE"],
    ]);
    const tables = tableEntries(r, "mysql");
    expect(tables).toEqual([
      { schema: "", name: "users", view: false },
      { schema: "", name: "active_users", view: true },
    ]);
    // スキーマがないので、スキーマが空のグループ 1 つにまとまる
    expect(groupBySchema(tables, [])).toEqual([{ schema: "", tables, routines: [] }]);
  });

  it("PostgreSQL の結果を読み取り、スキーマごとにまとめる", () => {
    const r = result([
      ["app", "orders", "BASE TABLE"],
      ["public", "users", "BASE TABLE"],
      ["public", "v_users", "VIEW"],
      ["public", null, "VIEW"],
    ]);
    const tables = tableEntries(r, "postgresql");
    expect(tables).toHaveLength(3);
    expect(groupBySchema(tables, [])).toEqual([
      { schema: "app", tables: [{ schema: "app", name: "orders", view: false }], routines: [] },
      {
        schema: "public",
        tables: [
          { schema: "public", name: "users", view: false },
          { schema: "public", name: "v_users", view: true },
        ],
        routines: [],
      },
    ]);
  });
});

describe("関数・プロシージャの一覧", () => {
  it("MySQL は接続中のデータベース、PostgreSQL はシステム以外のスキーマのもの（拡張機能のものを除く）を取得する", () => {
    expect(listRoutinesSql("mysql")).toContain("ROUTINE_SCHEMA = DATABASE()");
    // 引数の名前を含めず、型の並びだけを取る（to_regprocedure に渡せる形）
    expect(listRoutinesSql("postgresql")).toContain("oidvectortypes(p.proargtypes)");
    const pg = listRoutinesSql("postgresql");
    expect(pg).toContain("NOT IN ('pg_catalog', 'information_schema')");
    expect(pg).toContain("p.prokind IN ('f', 'p')");
    expect(pg).toContain("d.deptype = 'e'");
  });

  it("MySQL の結果を読み取る", () => {
    const r = result([
      ["calc", "FUNCTION"],
      ["cleanup", "PROCEDURE"],
      [null, "FUNCTION"],
    ]);
    expect(routineEntries(r, "mysql")).toEqual([
      { schema: "", name: "calc", kind: "function", args: "" },
      { schema: "", name: "cleanup", kind: "procedure", args: "" },
    ]);
  });

  it("PostgreSQL の結果を読み取り、引数の型を残す", () => {
    const r = result([
      ["public", "calc", "f", "integer"],
      ["public", "calc", "f", "integer, text"],
      ["public", "cleanup", "p", ""],
    ]);
    const routines = routineEntries(r, "postgresql");
    expect(routines.map(routineLabel)).toEqual(["calc(integer)", "calc(integer, text)", "cleanup()"]);
    expect(routines.map((x) => x.kind)).toEqual(["function", "function", "procedure"]);
  });

  it("テーブルと関数を、スキーマの名前の順にまとめる", () => {
    const groups = groupBySchema(
      [{ schema: "public", name: "users", view: false }],
      [
        { schema: "app", name: "f", kind: "function", args: "" },
        { schema: "public", name: "g", kind: "function", args: "" },
      ],
    );
    expect(groups.map((g) => [g.schema, g.tables.length, g.routines.length])).toEqual([
      ["app", 0, 1],
      ["public", 1, 1],
    ]);
  });

  it("MySQL の表示名は名前だけにする", () => {
    expect(routineLabel({ schema: "", name: "calc", kind: "function", args: "" })).toBe("calc");
    expect(routineFullName({ schema: "", name: "calc", kind: "function", args: "" })).toBe("calc");
  });

  it("PostgreSQL の完全な名前は、スキーマと引数の型を付ける", () => {
    expect(routineFullName({ schema: "public", name: "calc", kind: "function", args: "integer" })).toBe("public.calc(integer)");
  });
});

describe("テーブルの SELECT", () => {
  it("識別子を方言の引用符で囲み、中の引用符は重ねる", () => {
    expect(quoteIdentifier("a`b", "mysql")).toBe("`a``b`");
    expect(quoteIdentifier('a"b', "postgresql")).toBe('"a""b"');
    expect(quoteIdentifier("a`b", "postgresql")).toBe('"a`b"');
  });

  it("MySQL はテーブル名だけ、PostgreSQL はスキーマ付きで書く", () => {
    expect(selectTableSql({ schema: "", name: "users", view: false }, "mysql")).toBe(
      "SELECT * FROM `users` LIMIT 100;",
    );
    expect(selectTableSql({ schema: "public", name: "Users", view: false }, "postgresql")).toBe(
      'SELECT * FROM "public"."Users" LIMIT 100;',
    );
  });
});

describe("visibleDatabases", () => {
  const names = ["app", "information_schema", "mysql"];
  it("システム用を除く。表示する設定なら除かない", () => {
    expect(visibleDatabases(names, false, "mysql")).toEqual(["app"]);
    expect(visibleDatabases(names, true, "mysql")).toEqual(names);
  });
  it("エンジンが未設定なら判定できないので除かない", () => {
    expect(visibleDatabases(names, false, "")).toEqual(names);
  });
});

describe("databaseChoices", () => {
  it("今のデータベースが一覧にあればそのまま", () => {
    expect(databaseChoices(["app", "log"], "log")).toEqual(["app", "log"]);
  });
  it("一覧にない今のデータベース（取得前・隠したシステム用）は先頭に足す", () => {
    expect(databaseChoices([], "app")).toEqual(["app"]);
    expect(databaseChoices(["app"], "mysql")).toEqual(["mysql", "app"]);
  });
  it("指定しないときは足さない", () => {
    expect(databaseChoices(["app"], "")).toEqual(["app"]);
  });
});

describe("columnEntries", () => {
  it("MySQL はスキーマを空にし、名前が文字列でない行は除く", () => {
    const r = result([["users", "id", "int"], ["users", "name", null], [null, "x", "int"]]);
    expect(columnEntries(r, "mysql")).toEqual([
      { schema: "", table: "users", name: "id", type: "int" },
      { schema: "", table: "users", name: "name", type: "" },
    ]);
  });

  it("PostgreSQL はスキーマも読み取る", () => {
    const r = result([["public", "users", "id", "integer"]]);
    expect(columnEntries(r, "postgresql")).toEqual([{ schema: "public", table: "users", name: "id", type: "integer" }]);
  });
});

describe("quoteLiteral", () => {
  it("MySQL は ' を重ね、\\ をエスケープする", () => {
    expect(quoteLiteral("o'k\\x", "mysql")).toBe("'o''k\\\\x'");
  });

  it("PostgreSQL はドル引用符で囲み、中身に現れるタグは避ける", () => {
    expect(quoteLiteral("users", "postgresql")).toBe("$n$users$n$");
    expect(quoteLiteral("a$n$b", "postgresql")).toBe("$nn$a$n$b$nn$");
    // 末尾が閉じのタグの一部になって、早く閉じてしまわないように
    expect(quoteLiteral("a$n", "postgresql")).toBe("$nn$a$n$nn$");
  });
});
