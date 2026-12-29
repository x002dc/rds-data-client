import { reactive, shallowReactive } from "vue";
import { appError, executeSql, toConfig, type CommandError, type QueryResult } from "./api";
import {
  columnEntries,
  databaseNames,
  groupBySchema,
  listColumnsSql,
  listDatabasesSql,
  listRoutinesSql,
  listTablesSql,
  routineEntries,
  tableEntries,
  type ColumnEntry,
  type RoutineEntry,
  type SchemaGroup,
  type TableEntry,
} from "./catalog";
import type { SavedConnection } from "./connections";
import { msg } from "./i18n";
import { definitionQueries, parseDefinition, type TableDefinition } from "./tableDefinition";
import { parseRoutineDefinition, routineDefinitionQueries, type RoutineDefinition } from "./routineDefinition";
import type { Dialect } from "./sql";
import type { TreeState } from "./tree";

/**
 * ツリーの状態を作る。データベースの一覧は、実行先のデータベースの選択肢にも使うため App が持つ。
 * 一覧は数千件になることがあるので、深く reactive にしない。ノードの状態は丸ごと置き換えて更新する。
 */
export function createTreeState(): TreeState {
  return {
    databases: shallowReactive<TreeState["databases"]>({}),
    tables: shallowReactive<TreeState["tables"]>({}),
    openSchemas: reactive<TreeState["openSchemas"]>({}),
    openFolders: reactive<TreeState["openFolders"]>({}),
    columns: shallowReactive<TreeState["columns"]>({}),
  };
}

function engineOf(c: SavedConnection): Dialect {
  if (c.engine) return c.engine;
  throw appError(msg.value.tree.noEngine, msg.value.tree.noEngineHint);
}

/** 接続先のデータベースの一覧を取得する。 */
export async function fetchDatabases(c: SavedConnection): Promise<string[]> {
  const dialect = engineOf(c);
  return databaseNames(await executeSql(toConfig(c, ""), listDatabasesSql(dialect), null));
}

/** データベースのテーブル（ビューを含む）と関数・プロシージャの一覧を、スキーマごとにまとめて取得する。取得の SQL は同時に実行する。 */
export async function fetchTables(c: SavedConnection, database: string): Promise<SchemaGroup[]> {
  const dialect = engineOf(c);
  const config = toConfig(c, database);
  const [tables, routines] = await Promise.all([
    executeSql(config, listTablesSql(dialect), null),
    executeSql(config, listRoutinesSql(dialect), null),
  ]);
  return groupBySchema(tableEntries(tables, dialect), routineEntries(routines, dialect));
}

/** データベースのカラムの一覧を取得する（SQL エディタの補完に使う）。 */
export async function fetchColumns(c: SavedConnection, database: string): Promise<ColumnEntry[]> {
  const dialect = engineOf(c);
  return columnEntries(await executeSql(toConfig(c, database), listColumnsSql(dialect), null), dialect);
}

/** キーごとの SQL を同時に実行して、同じキーで結果を返す。 */
async function runAll(c: SavedConnection, database: string, queries: Record<string, string>): Promise<Record<string, QueryResult>> {
  const config = toConfig(c, database);
  const entries = await Promise.all(
    Object.entries(queries).map(async ([key, sql]) => [key, await executeSql(config, sql, null)] as [string, QueryResult]),
  );
  return Object.fromEntries(entries);
}

function notFound(what: "table" | "function" | "procedure"): CommandError {
  return appError(msg.value.tree.notFound[what], msg.value.tree.notFoundHint);
}

/** テーブル定義を取得する。取得の SQL は同時に実行する。テーブルが見つからなければエラーにする。 */
export async function fetchDefinition(c: SavedConnection, database: string, table: TableEntry): Promise<TableDefinition> {
  const dialect = engineOf(c);
  const definition = parseDefinition(table, dialect, await runAll(c, database, definitionQueries(table, dialect)));
  if (definition) return definition;
  throw notFound("table");
}

/** 関数・プロシージャの定義を取得する。取得の SQL は同時に実行する。見つからなければエラーにする。 */
export async function fetchRoutineDefinition(c: SavedConnection, database: string, routine: RoutineEntry): Promise<RoutineDefinition> {
  const dialect = engineOf(c);
  const definition = parseRoutineDefinition(routine, dialect, await runAll(c, database, routineDefinitionQueries(routine, dialect)));
  if (definition) return definition;
  throw notFound(routine.kind);
}
