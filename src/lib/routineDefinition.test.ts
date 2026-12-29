import { describe, expect, it } from "vitest";
import type { QueryResult } from "./api";
import type { RoutineEntry } from "./catalog";
import { parseRoutineDefinition, routineDefinitionQueries } from "./routineDefinition";

const result = (rows: QueryResult["rows"]): QueryResult => ({ columns: [], rows, numberOfRecordsUpdated: 0, elapsedMs: 0 });

const mysqlFn: RoutineEntry = { schema: "", name: "o'calc", kind: "function", args: "" };
const pgFn: RoutineEntry = { schema: "public", name: "calc", kind: "function", args: "integer, text" };

describe("routineDefinitionQueries", () => {
  it("MySQL は名前をリテラルと識別子で埋め込み、種類で SHOW CREATE を分ける", () => {
    const q = routineDefinitionQueries(mysqlFn, "mysql");
    expect(Object.keys(q)).toEqual(["parameters", "ddl"]);
    expect(q.parameters).toContain("SPECIFIC_NAME = 'o''calc' AND ROUTINE_TYPE = 'FUNCTION'");
    expect(q.ddl).toBe("SHOW CREATE FUNCTION `o'calc`");
    expect(routineDefinitionQueries({ ...mysqlFn, kind: "procedure" }, "mysql").ddl).toBe("SHOW CREATE PROCEDURE `o'calc`");
  });

  it("PostgreSQL はスキーマ・名前・引数の型で探す（同じ名前のものを見分ける）", () => {
    const q = routineDefinitionQueries(pgFn, "postgresql");
    expect(Object.keys(q)).toEqual(["routine", "parameters"]);
    expect(q.routine).toContain('to_regprocedure($n$"public"."calc"(integer, text)$n$)');
    expect(q.parameters).toContain('to_regprocedure($n$"public"."calc"(integer, text)$n$)');
  });
});

describe("parseRoutineDefinition", () => {
  it("MySQL の関数は、位置 0 の行を戻り値にし、引数の種類がなければ IN にする", () => {
    const d = parseRoutineDefinition(mysqlFn, "mysql", {
      parameters: result([
        [0, null, null, "int"],
        [1, null, "a", "int"],
        [2, null, "b", "varchar(10)"],
      ]),
      ddl: result([["o'calc", "", "CREATE FUNCTION ...", "utf8mb4"]]),
    });
    expect(d).toEqual({
      parameters: [
        { name: "a", mode: "IN", type: "int" },
        { name: "b", mode: "IN", type: "varchar(10)" },
      ],
      returns: "int",
      ddl: "CREATE FUNCTION ...",
      ddlNote: null,
    });
  });

  it("MySQL で CREATE 文を見る権限がなければ、そのことを伝える", () => {
    const proc = { ...mysqlFn, kind: "procedure" as const };
    const d = parseRoutineDefinition(proc, "mysql", {
      parameters: result([[1, "OUT", "n", "int"]]),
      ddl: result([["o'calc", "", null, "utf8mb4"]]),
    });
    expect(d?.parameters).toEqual([{ name: "n", mode: "OUT", type: "int" }]);
    expect(d?.returns).toBeNull();
    expect(d?.ddl).toBe("");
    expect(d?.ddlNote).toBe("mysqlNoDdl");
  });

  it("MySQL で見つからなければ null", () => {
    expect(parseRoutineDefinition(mysqlFn, "mysql", { parameters: result([]), ddl: result([]) })).toBeNull();
  });

  it("PostgreSQL は引数の種類を読み替え、戻り値と CREATE 文を読み取る", () => {
    const d = parseRoutineDefinition(pgFn, "postgresql", {
      routine: result([["integer", "CREATE OR REPLACE FUNCTION public.calc(...)"]]),
      parameters: result([
        [1, "i", "a", "integer"],
        [2, "v", "", "text[]"],
        [3, "o", "r", "integer"],
      ]),
    });
    expect(d).toEqual({
      parameters: [
        { name: "a", mode: "IN", type: "integer" },
        { name: "", mode: "VARIADIC", type: "text[]" },
        { name: "r", mode: "OUT", type: "integer" },
      ],
      returns: "integer",
      ddl: "CREATE OR REPLACE FUNCTION public.calc(...)",
      ddlNote: null,
    });
  });

  it("PostgreSQL のプロシージャは戻り値を持たない", () => {
    const proc = { ...pgFn, kind: "procedure" as const };
    const d = parseRoutineDefinition(proc, "postgresql", { routine: result([[null, "CREATE PROCEDURE ..."]]), parameters: result([]) });
    expect(d?.returns).toBeNull();
  });

  it("PostgreSQL で見つからなければ null", () => {
    expect(parseRoutineDefinition(pgFn, "postgresql", { routine: result([]), parameters: result([]) })).toBeNull();
  });
});
