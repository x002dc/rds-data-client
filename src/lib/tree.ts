import { toCommandError, type CommandError } from "./api";
import { visibleDatabases, type ColumnEntry, type RoutineEntry, type SchemaGroup, type TableEntry } from "./catalog";
import type { SavedConnection } from "./connections";
import { msg } from "./i18n";

/**
 * 左のツリー（接続先 → データベース → [スキーマ →] 種類のフォルダー → テーブル・ビュー・関数・プロシージャ）の状態と、それを 1 行ずつに並べる処理。
 * 状態は App.vue が持ち、ConnectionTree.vue（開閉）と App.vue（実行先の選択肢のための取得、接続先の変更での破棄）が更新する。
 * 一覧を取得する関数は treeData.ts にある。
 */

/** 一覧の取得状態。 */
export type Load<T> = { status: "loading" } | { status: "ok"; value: T } | { status: "error"; error: CommandError };

/**
 * 開閉できるノードの状態。閉じても取得した一覧は残し、もう一度開いたときに使う（失敗していたら取り直す）。
 * `token` は取得ごとに作り直す。取得中にノードが捨てられたり取り直されたりしたら、古い結果を捨てるのに使う。
 */
export interface Branch<T> {
  expanded: boolean;
  load: Load<T>;
  token: object;
}

export interface TreeState {
  /** 接続先の id ごとのデータベースの一覧。 */
  databases: Record<string, Branch<string[]>>;
  /** `tableKey` ごとのテーブルの一覧。取得したときにスキーマごとにまとめておく。 */
  tables: Record<string, Branch<SchemaGroup[]>>;
  /** 開いている PostgreSQL のスキーマ（`schemaKey`）。 */
  openSchemas: Record<string, boolean>;
  /** 種類のフォルダーの開閉（`folderKey`）。値がなければ、テーブルのフォルダーだけを開く。 */
  openFolders: Record<string, boolean>;
  /** `tableKey` ごとのカラムの一覧。ツリーには出さず、SQL エディタの補完に使う（`expanded` は使わない）。 */
  columns: Record<string, Branch<ColumnEntry[]>>;
}

export const tableKey = (id: string, database: string) => JSON.stringify([id, database]);
export const schemaKey = (id: string, database: string, schema: string) => JSON.stringify([id, database, schema]);
export const folderKey = (id: string, database: string, schema: string, folder: FolderKind) =>
  JSON.stringify([id, database, schema, "folder", folder]);

/** 種類のフォルダー。 */
export type FolderKind = "tables" | "views" | "functions" | "procedures";

/** フォルダーが開いているか。開閉したことがなければ、テーブルのフォルダーだけを開いておく。 */
export function isFolderOpen(state: TreeState, key: string, folder: FolderKind): boolean {
  return state.openFolders[key] ?? folder === "tables";
}

/** `tableKey` / `schemaKey` で作ったキーが、その接続先のものか。 */
export function belongsTo(key: string, id: string): boolean {
  return key.startsWith(JSON.stringify([id]).slice(0, -1) + ",");
}

/** ツリーの 1 行。`level` は字下げの深さ。 */
export type Row = { key: string; level: number } & (
  | { kind: "connection"; c: SavedConnection; expanded: boolean }
  | { kind: "database"; c: SavedConnection; database: string; expanded: boolean }
  | { kind: "schema"; schema: string; expanded: boolean }
  | { kind: "folder"; folder: FolderKind; count: number; expanded: boolean }
  | { kind: "table"; c: SavedConnection; database: string; table: TableEntry }
  | { kind: "routine"; c: SavedConnection; database: string; routine: RoutineEntry }
  | { kind: "error"; error: CommandError }
  | { kind: "status"; text: string }
);

/** 取得中・失敗・空のときはその行を足して null を返す。一覧があればそれを返す。 */
function branchRows<T>(out: Row[], branch: Branch<T[]>, key: string, level: number, empty: string): T[] | null {
  const l = branch.load;
  if (l.status === "loading") out.push({ kind: "status", key: `${key}:loading`, level, text: msg.value.common.loading });
  else if (l.status === "error") out.push({ kind: "error", key: `${key}:error`, level, error: l.error });
  else if (l.value.length === 0) out.push({ kind: "status", key: `${key}:empty`, level, text: empty });
  else return l.value;
  return null;
}

/**
 * 開いている部分のノードを、上から順に 1 行ずつ並べる。
 * テーブルが数千あっても全行を出す（仮想スクロールはしない）。
 *
 * 空の種類のフォルダーは出さない。
 *
 * `filter` が空でなければ、接続先・データベース・テーブル・ビュー・関数・プロシージャの名前で絞り込む（部分一致、大文字と小文字は区別しない）。
 * - 探すのは開いている部分だけ（閉じているノードの中は探さない。一覧を取りにも行かない）
 * - 名前が一致したノードは、中身を絞り込まずにそのまま出す
 * - 一致したノードの親は、つながりが分かるように残す。絞り込み中は、一致しない親の下の「読み込み中…」やエラーは出さない
 */
export function buildRows(connections: SavedConnection[], state: TreeState, includeSystem: boolean, filter = ""): Row[] {
  const query = filter.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(query);
  const out: Row[] = [];
  for (const c of connections) {
    // narrow: この下を絞り込むか（絞り込み中で、ここまでの名前が一致していない）
    const narrow = query !== "" && !matches(c.name);
    const dbBranch = state.databases[c.id];
    const children: Row[] = [];
    if (dbBranch?.expanded) databaseRows(children, c, dbBranch, narrow);
    if (narrow && children.length === 0) continue;
    out.push({ kind: "connection", key: c.id, level: 0, c, expanded: dbBranch?.expanded ?? false }, ...children);
  }
  if (query !== "" && out.length === 0) {
    out.push({ kind: "status", key: "filter:none", level: 0, text: msg.value.tree.noMatch });
  }
  return out;

  function databaseRows(out: Row[], c: SavedConnection, dbBranch: Branch<string[]>, narrow: boolean) {
    const names = branchRows(narrow ? [] : out, dbBranch, c.id, 1, msg.value.tree.noDatabases);
    if (!names) return;
    const visible = visibleDatabases(names, includeSystem, c.engine);
    if (visible.length === 0 && !narrow) {
      const text = msg.value.tree.onlySystemDatabases;
      out.push({ kind: "status", key: `${c.id}:hidden`, level: 1, text });
    }
    for (const database of visible) {
      const dbNarrow = narrow && !matches(database);
      const key = tableKey(c.id, database);
      const tableBranch = state.tables[key];
      const children: Row[] = [];
      if (tableBranch?.expanded) tableRows(children, c, database, tableBranch, dbNarrow);
      if (dbNarrow && children.length === 0) continue;
      out.push({ kind: "database", key, level: 1, c, database, expanded: tableBranch?.expanded ?? false }, ...children);
    }
  }

  function tableRows(out: Row[], c: SavedConnection, database: string, tableBranch: Branch<SchemaGroup[]>, narrow: boolean) {
    const key = tableKey(c.id, database);
    const groups = branchRows(narrow ? [] : out, tableBranch, key, 2, msg.value.tree.noContents);
    if (!groups) return;
    for (const group of groups) {
      let level = 2;
      // MySQL はスキーマがないので、テーブルをデータベースの直下に並べる
      let schemaRow: Row | null = null;
      if (group.schema) {
        const k = schemaKey(c.id, database, group.schema);
        const expanded = state.openSchemas[k] ?? false;
        schemaRow = { kind: "schema", key: k, level, schema: group.schema, expanded };
        if (!expanded) {
          if (!narrow) out.push(schemaRow);
          continue;
        }
        level = 3;
      }
      const children = folderRows(c, database, group, level, narrow);
      if (narrow && children.length === 0) continue;
      if (schemaRow) out.push(schemaRow);
      out.push(...children);
    }
  }

  /** スキーマ（MySQL はデータベース）の下の、種類ごとのフォルダーとその中身の行。 */
  function folderRows(c: SavedConnection, database: string, group: SchemaGroup, level: number, narrow: boolean): Row[] {
    const tableRow = (table: TableEntry): Row => ({
      kind: "table",
      key: JSON.stringify([c.id, database, table.schema, table.name]),
      level: level + 1,
      c,
      database,
      table,
    });
    const routineRow = (routine: RoutineEntry): Row => ({
      kind: "routine",
      key: JSON.stringify([c.id, database, routine.schema, "routine", routine.kind, routine.name, routine.args]),
      level: level + 1,
      c,
      database,
      routine,
    });
    const folders: { folder: FolderKind; count: number; rows: () => Row[] }[] = [
      { folder: "tables", ...items(group.tables.filter((t) => !t.view), tableRow) },
      { folder: "views", ...items(group.tables.filter((t) => t.view), tableRow) },
      { folder: "functions", ...items(group.routines.filter((r) => r.kind === "function"), routineRow) },
      { folder: "procedures", ...items(group.routines.filter((r) => r.kind === "procedure"), routineRow) },
    ];
    const out: Row[] = [];
    for (const { folder, count, rows } of folders) {
      if (count === 0) continue;
      const key = folderKey(c.id, database, group.schema, folder);
      const expanded = isFolderOpen(state, key, folder);
      const folderRow: Row = { kind: "folder", key, level, folder, count, expanded };
      if (!expanded) {
        if (!narrow) out.push(folderRow);
        continue;
      }
      const children = rows();
      if (narrow && children.length === 0) continue;
      out.push(folderRow, ...children);
    }
    return out;

    /** フォルダーの中身。絞り込み中は、名前が一致するものの行だけを作る。 */
    function items<T extends { name: string }>(list: T[], toRow: (item: T) => Row) {
      return {
        count: list.length,
        rows: () => (narrow ? list.filter((x) => matches(x.name)) : list).map(toRow),
      };
    }
  }
}

/** 取得が失敗したときに呼ぶ関数（ログイン状態に反映するため）。 */
export type OnLoadError = (error: CommandError) => void;

/**
 * 一覧を取得して `store[key]` に入れる。取得中にノードが捨てられたり取り直されたりしていたら、結果は使わない
 * （失敗しても `onError` を呼ばない）。
 */
async function load<T>(
  store: Record<string, Branch<T>>,
  key: string,
  fetch: () => Promise<T>,
  expanded: boolean,
  onError: OnLoadError | undefined,
): Promise<void> {
  const token = {};
  store[key] = { expanded, load: { status: "loading" }, token };
  // 取得中に閉じたり開いたりしても token は引き継がれる。開閉の状態はそのときのものを残す
  const settle = (load: Load<T>): boolean => {
    const branch = store[key];
    if (branch?.token !== token) return false;
    store[key] = { ...branch, load };
    return true;
  };
  try {
    settle({ status: "ok", value: await fetch() });
  } catch (e) {
    const error = toCommandError(e);
    if (settle({ status: "error", error })) onError?.(error);
  }
}

/**
 * 開いていれば閉じる。閉じていれば開き、まだ取得していないか失敗していたら取得する。
 * `store` の値は丸ごと置き換えるので、shallowReactive でも再描画される。取得が終わったら解決する。
 */
export function toggle<T>(
  store: Record<string, Branch<T>>,
  key: string,
  fetch: () => Promise<T>,
  onError?: OnLoadError,
): Promise<void> {
  const branch = store[key];
  if (branch && (branch.expanded || branch.load.status !== "error")) {
    store[key] = { ...branch, expanded: !branch.expanded };
    return Promise.resolve();
  }
  return load(store, key, fetch, true, onError);
}

/**
 * 開閉はそのままで、まだ取得していないか失敗していたら取得する（実行先のデータベースの選択肢に使う）。
 * 取得中や取得済みなら何もしない。
 */
export function ensureLoaded<T>(
  store: Record<string, Branch<T>>,
  key: string,
  fetch: () => Promise<T>,
  onError?: OnLoadError,
): Promise<void> {
  const branch = store[key];
  if (branch && branch.load.status !== "error") return Promise.resolve();
  return load(store, key, fetch, branch?.expanded ?? false, onError);
}

/** 接続先に関係するノードを捨てる。取得中の結果も `load` で捨てられる。 */
export function forget(state: TreeState, id: string) {
  delete state.databases[id];
  for (const key of Object.keys(state.tables)) if (belongsTo(key, id)) delete state.tables[key];
  for (const key of Object.keys(state.openSchemas)) if (belongsTo(key, id)) delete state.openSchemas[key];
  for (const key of Object.keys(state.openFolders)) if (belongsTo(key, id)) delete state.openFolders[key];
  for (const key of Object.keys(state.columns)) if (belongsTo(key, id)) delete state.columns[key];
}
