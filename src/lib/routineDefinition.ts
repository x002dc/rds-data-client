import type { QueryResult } from "./api";
import { quoteIdentifier, quoteLiteral, str, strOrNull, type RoutineEntry } from "./catalog";
import type { Dialect } from "./sql";

/**
 * 関数・プロシージャの定義（引数・戻り値・CREATE 文）を取得する SQL と、その結果の読み取り。
 * どの SQL も読み取りだけを行う。接続時に指定したデータベースの中から探す。
 * - MySQL: information_schema.PARAMETERS と SHOW CREATE FUNCTION / PROCEDURE
 * - PostgreSQL: pg_proc と pg_get_functiondef。同じ名前のものは、引数の型で見分ける
 */

export interface RoutineParameter {
  name: string;
  /** IN / OUT / INOUT など。 */
  mode: string;
  type: string;
}

export interface RoutineDefinition {
  parameters: RoutineParameter[];
  /** 戻り値の型。プロシージャは null。 */
  returns: string | null;
  /** CREATE 文。表示する権限がなければ空。 */
  ddl: string;
  /** CREATE 文についての注意（表示する権限がないことなど）。なければ null。文言は表示するときに `msg.definition.routine` から引く。 */
  ddlNote: "mysqlNoDdl" | null;
}

/** PostgreSQL の関数の oid。見つからなければ NULL。`args` は引数の型の並び（`listRoutinesSql` の oidvectortypes）。 */
function pgRoutine(r: RoutineEntry): string {
  const signature = `${quoteIdentifier(r.schema, "postgresql")}.${quoteIdentifier(r.name, "postgresql")}(${r.args})`;
  return `to_regprocedure(${quoteLiteral(signature, "postgresql")})`;
}

/** 関数・プロシージャの定義を取得する SQL。キーごとに 1 回ずつ実行する。 */
export function routineDefinitionQueries(r: RoutineEntry, dialect: Dialect): Record<string, string> {
  if (dialect === "mysql") {
    const type = r.kind === "function" ? "FUNCTION" : "PROCEDURE";
    return {
      // 関数の戻り値は ORDINAL_POSITION が 0 の行に入る
      parameters:
        "SELECT ORDINAL_POSITION, PARAMETER_MODE, PARAMETER_NAME, DTD_IDENTIFIER FROM information_schema.PARAMETERS" +
        ` WHERE SPECIFIC_SCHEMA = DATABASE() AND SPECIFIC_NAME = ${quoteLiteral(r.name, "mysql")} AND ROUTINE_TYPE = '${type}'` +
        " ORDER BY ORDINAL_POSITION",
      ddl: `SHOW CREATE ${type} ${quoteIdentifier(r.name, "mysql")}`,
    };
  }
  const oid = pgRoutine(r);
  return {
    routine: `SELECT pg_get_function_result(p.oid), pg_get_functiondef(p.oid) FROM pg_proc p WHERE p.oid = ${oid}`,
    // 引数の種類と名前は、すべての引数（OUT を含む）の型の並びに合わせて入っている。IN だけのときは proallargtypes が NULL
    parameters:
      "SELECT a.ord, COALESCE(p.proargmodes[a.ord]::text, 'i'), COALESCE(p.proargnames[a.ord], ''), format_type(a.t, NULL)" +
      " FROM pg_proc p CROSS JOIN LATERAL unnest(COALESCE(p.proallargtypes, p.proargtypes::oid[])) WITH ORDINALITY AS a(t, ord)" +
      ` WHERE p.oid = ${oid} ORDER BY a.ord`,
  };
}

/** PostgreSQL の引数の種類（proargmodes）。 */
const PG_MODES: Record<string, string> = { i: "IN", o: "OUT", b: "INOUT", v: "VARIADIC", t: "TABLE" };

/**
 * `routineDefinitionQueries` の結果を読み取る。関数・プロシージャが見つからなければ null を返す。
 * `results` は `routineDefinitionQueries` と同じキーで、それぞれの実行結果を入れる。
 */
export function parseRoutineDefinition(
  r: RoutineEntry,
  dialect: Dialect,
  results: Record<string, QueryResult>,
): RoutineDefinition | null {
  if (dialect === "mysql") {
    // SHOW CREATE は、見つからなければエラーになる。権限がなければ CREATE 文の列が NULL になる
    const row = results.ddl.rows[0];
    if (!row) return null;
    const ddl = str(row[2]);
    const rows = results.parameters.rows;
    return {
      parameters: rows
        .filter((p) => Number(p[0]) > 0)
        .map((p) => ({ name: str(p[2]), mode: str(p[1]) || "IN", type: str(p[3]) })),
      returns: r.kind === "function" ? strOrNull(rows.find((p) => Number(p[0]) === 0)?.[3]) : null,
      ddl,
      ddlNote: ddl ? null : "mysqlNoDdl",
    };
  }
  const row = results.routine.rows[0];
  if (!row) return null;
  return {
    parameters: results.parameters.rows.map((p) => ({
      name: str(p[2]),
      mode: PG_MODES[str(p[1])] ?? str(p[1]),
      type: str(p[3]),
    })),
    returns: r.kind === "function" ? strOrNull(row[0]) : null,
    ddl: str(row[1]),
    ddlNote: null,
  };
}
