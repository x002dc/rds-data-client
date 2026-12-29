<script setup lang="ts">
import { computed, markRaw, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, useTemplateRef, watch, type Raw } from "vue";
import { Codemirror } from "vue-codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { Compartment, Prec } from "@codemirror/state";
import { useDark, useToggle } from "@vueuse/core";
import {
  CircleAlert,
  Loader,
  LogIn,
  Moon,
  Play,
  WandSparkles,
  Plus,
  TriangleAlert,
  History,
  Info,
  Star,
  Sun,
  Undo2,
  Check,
  X,
} from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ConnectionTree from "./components/ConnectionTree.vue";
import ConnectionDialog from "./components/ConnectionDialog.vue";
import ResultTable from "./components/ResultTable.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import LoginDialog from "./components/LoginDialog.vue";
import LogoutDialog from "./components/LogoutDialog.vue";
import HistoryDialog from "./components/HistoryDialog.vue";
import FavoritesDialog from "./components/FavoritesDialog.vue";
import FavoriteSaveDialog from "./components/FavoriteSaveDialog.vue";
import TabMenu from "./components/TabMenu.vue";
import SettingsDialog from "./components/SettingsDialog.vue";
import { csvFormulaGuard, includeSystem } from "@/lib/settings";
import TableDefinitionView from "./components/TableDefinitionView.vue";
import RoutineDefinitionView from "./components/RoutineDefinitionView.vue";
import {
  awsLogin,
  awsLogout,
  profileLoginMethod,
  cancelAwsLogin,
  connectionKey,
  beginTransaction,
  commitTransaction,
  executeSql,
  exportResult,
  classifyCommitError,
  commitFailureNote,
  rollbackTransaction,
  appError,
  toCommandError,
  sameConfig,
  toConfig,
  type CommandError,
  type CommitFailure,
  type ConnectionConfig,
  type QueryResult,
} from "@/lib/api";
import {
  CONNECTIONS_KEY,
  emptyConnection,
  loadSavedState,
  type ActiveTarget,
  type SavedConnection,
} from "@/lib/connections";
import {
  databaseChoices as choicesOf,
  routineLabel,
  selectTableSql,
  visibleDatabases,
  type RoutineEntry,
  type TableEntry,
} from "@/lib/catalog";
import { isLoginErrorFor } from "@/lib/login";
import { ensureLoaded, forget, tableKey } from "@/lib/tree";
import { createTreeState, fetchColumns, fetchDatabases, fetchDefinition, fetchRoutineDefinition } from "@/lib/treeData";
import { sqlLanguage } from "@/editor/completion";
import { formatErrorText, formatSql } from "@/editor/formatSql";
import { exportFileName, formatResult, type ExportFormat, type SaveNotice } from "@/lib/exportResult";
import {
  addFavorite,
  FAVORITES_KEY,
  loadFavorites,
  removeFavorite,
  renameFavorite,
  type Favorite,
} from "@/lib/favorites";
import { addHistory, failureOf, HISTORY_KEY, loadHistory, outcomeOf, outcomeText, type HistoryEntry } from "@/lib/history";
import { busyElsewhere, isTabBusy, newTabTitle } from "@/lib/tabs";
import { dangerReason, isDdl, splitStatements, statementAt, type Dialect } from "@/lib/sql";
import {
  changeCount,
  emptyChanges,
  parseEditableSelect,
  parseTableColumns,
  planStatements,
  resolveEditTarget,
  tableColumnsSql,
  type EditState,
} from "@/lib/gridEdit";
import { msg } from "@/lib/i18n";
import { executedHighlight, setExecutedRange } from "@/editor/highlight";
import { editorTheme } from "@/editor/editorTheme";
import { trackPointerDrag } from "@/lib/pointerDrag";
import { useLoginStatus } from "@/composables/useLoginStatus";
import { useTabs, type Tab } from "@/composables/useTabs";
import { useTransaction } from "@/composables/useTransaction";

/** ライト / ダーク。画面右上のボタンで切り替え、端末に保存する（初回は OS の設定に合わせる）。 */
const isDark = useDark({ storageKey: "rds-data-client.theme" });
const toggleDark = useToggle(isDark);

const saved = loadSavedState(localStorage, () => crypto.randomUUID());
/** 保存した接続先。 */
const connections = ref<SavedConnection[]>(saved.connections);
// 以前の形式から引き継いだときも、すぐに新しい形式で保存する
watch(
  connections,
  (value) => {
    try {
      localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(value));
    } catch {
      // 端末の保存領域（数 MB）を超えたとき。前回保存した内容のまま残る。
      // 起動中（immediate）はタブがまだないので、描画のあとに知らせる。
      // 再起動すると接続先が消えるので、状態表示ではなく目立つエラー欄に出す
      void nextTick(() => {
        activeTab.value.error = appError(
          msg.value.app.connectionsSaveFailed,
          msg.value.app.connectionsSaveFailedHint,
        );
      });
    }
  },
  { deep: true, immediate: true },
);

const { tabs, activeTabId, activeTab, queryTabs, openTab, closeTabs } = useTabs(
  new Set(connections.value.map((c) => c.id)),
  saved.active,
);

/** 今のタブの結果を保存した結果。保存した後に実行し直していれば出さない。 */
const activeSaveNotice = computed<SaveNotice | null>(() => {
  const { saveNotice, result } = activeTab.value;
  return saveNotice && result && toRaw(saveNotice.result) === toRaw(result) ? saveNotice : null;
});

/** 今のタブの実行先。 */
const active = computed(() => activeTab.value.target);
const activeConnection = computed(() => connections.value.find((c) => c.id === active.value?.connectionId) ?? null);
/** 今のタブの実行先の接続設定。接続先を選んでいなければ null。 */
const conn = computed<ConnectionConfig | null>(() => configOf(activeTab.value));
const production = computed(() => conn.value?.production ?? false);

function configOf(tab: Tab): ConnectionConfig | null {
  const c = connections.value.find((x) => x.id === tab.target?.connectionId);
  return c && tab.target ? toConfig(c, tab.target.database) : null;
}

/** SQL エディタの高さ（px）。エディタと結果の間の境界線をドラッグして変える。保存はしない。 */
const EDITOR_MIN_HEIGHT = 80;
const editorHeight = ref(200);
const appElement = ref<HTMLElement | null>(null);

/** 結果の表やページャーが隠れないよう、下に 160px は残す。 */
function setEditorHeight(height: number) {
  const max = Math.max(EDITOR_MIN_HEIGHT, (appElement.value?.clientHeight ?? Infinity) - 160);
  editorHeight.value = Math.round(Math.min(max, Math.max(EDITOR_MIN_HEIGHT, height)));
}

// ウィンドウを小さくしたときも、結果を表示する場所を残す
const fitEditorHeight = () => setEditorHeight(editorHeight.value);
onMounted(() => window.addEventListener("resize", fitEditorHeight));
onBeforeUnmount(() => window.removeEventListener("resize", fitEditorHeight));

function startResize(event: PointerEvent) {
  const startHeight = editorHeight.value;
  trackPointerDrag(event, (_, dy) => setEditorHeight(startHeight + dy));
}

/** 左のツリーの幅（px）。ツリーとメインパネルの境界線をドラッグして変える。保存はしない。 */
const TREE_MIN_WIDTH = 180;
/** メインパネルに残す幅（px）。ツールバーのボタンが隠れないように。 */
const MAIN_MIN_WIDTH = 360;
const treeWidth = ref(260);
const layoutElement = ref<HTMLElement | null>(null);

function setTreeWidth(width: number) {
  const max = Math.max(TREE_MIN_WIDTH, (layoutElement.value?.clientWidth ?? Infinity) - MAIN_MIN_WIDTH);
  treeWidth.value = Math.round(Math.min(max, Math.max(TREE_MIN_WIDTH, width)));
}

// ウィンドウを狭くしたときも、メインパネルの幅を残す
const fitTreeWidth = () => setTreeWidth(treeWidth.value);
onMounted(() => window.addEventListener("resize", fitTreeWidth));
onBeforeUnmount(() => window.removeEventListener("resize", fitTreeWidth));

function startTreeResize(event: PointerEvent) {
  const startWidth = treeWidth.value;
  trackPointerDrag(event, (dx) => setTreeWidth(startWidth + dx));
}

/** SQL を実行中のタブ。実行は一度に 1 つだけ。 */
const runningTabId = ref<string | null>(null);
const running = computed(() => runningTabId.value !== null);
const { transactionId, transactionTabId, commitUncertain, rollbackFailed, startTransaction, endTransaction, markTransaction } =
  useTransaction();
const transactionTab = computed(() => tabs.value.find((t) => t.id === transactionTabId.value) ?? null);
const activity = computed(() => ({ runningTabId: runningTabId.value, transactionTabId: transactionTabId.value }));
/** 実行中やトランザクション中のタブは、実行先を切り替えられない（ほかのタブは切り替えられる）。 */
const locked = computed(() => isTabBusy(activeTab.value.id, activity.value));
/** 実行中やトランザクション中は、接続先を編集・削除できない（使っている接続先が変わらないように）。 */
const connectionsLocked = computed(() => running.value || transactionId.value !== null);

/** ダイアログで編集している接続先。null なら閉じている。 */
const editing = ref<SavedConnection | null>(null);
const editingIsNew = ref(false);

function addConnection() {
  editing.value = emptyConnection(crypto.randomUUID());
  editingIsNew.value = true;
}

function editConnection(id: string) {
  if (connectionsLocked.value) return;
  editing.value = connections.value.find((c) => c.id === id) ?? null;
  editingIsNew.value = false;
}

function saveConnection(c: SavedConnection) {
  const i = connections.value.findIndex((x) => x.id === c.id);
  if (i >= 0) connections.value[i] = c;
  else connections.value.push(c);
  // 実行先がまだないタブなら、そのまま実行先にする（実行中・トランザクション中のタブは実行先があるので変わらない）
  if (!activeTab.value.target) activeTab.value.target = { connectionId: c.id, database: "" };
  editing.value = null;
}

function removeConnection(id: string) {
  if (connectionsLocked.value) return;
  connections.value = connections.value.filter((c) => c.id !== id);
  for (const tab of tabs.value) if (tab.target?.connectionId === id) tab.target = null;
}

/** 空のタブを開く。今のタブの実行先は変えない。 */
function openQueryTab(target: ActiveTarget | null) {
  openTab(newTabTitle(tabs.value), "", target);
}

/** ＋で開くタブ。実行先は今のタブと同じにする。 */
function addTab() {
  openQueryTab(active.value ? { ...active.value } : null);
}

function closeTab(tab: Tab) {
  if (isTabBusy(tab.id, activity.value)) return;
  closeTabs([tab.id], tab.id);
}

/** タブの右クリックメニュー。 */
const tabMenu = useTemplateRef<InstanceType<typeof TabMenu>>("tabMenu");

/** 右クリックメニューに渡すタブの並び。SQL が書いてあるクエリのタブは、まとめて閉じる前に確かめる。 */
const tabMenuTabs = computed(() => tabs.value.map((t) => ({ id: t.id, hasSql: !t.definition && t.sql.trim() !== "" })));

const tabsElement = ref<HTMLElement | null>(null);

/** タブを切り替えたら、そのタブを見える位置までスクロールし、エディタにフォーカスを移す。 */
watch(activeTabId, async () => {
  await nextTick();
  tabsElement.value?.querySelector(".tab.current")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  activeTab.value.view?.focus();
});

/** タブの実行先の場所（「接続先 / データベース」）。実行先を選んでいなければ「未選択」。 */
function targetLocation(tab: Tab): string {
  const c = connections.value.find((x) => x.id === tab.target?.connectionId);
  if (!c || !tab.target) return msg.value.app.noTarget;
  return `${c.name} / ${tab.target.database || msg.value.common.noDatabase}${c.production ? msg.value.app.productionSuffix : ""}`;
}

const isProductionTab = (tab: Tab) => configOf(tab)?.production ?? false;

function onEditorReady(tab: Tab, view: EditorView) {
  tab.view = markRaw(view);
  if (tab.id === activeTabId.value) view.focus();
}

/** 実行先の接続先の DB エンジン。実行先がないか、エンジンを設定していなければ ""。 */
function engineOf(target: ActiveTarget | null): Dialect | "" {
  return connections.value.find((c) => c.id === target?.connectionId)?.engine ?? "";
}

/** テーブルの SELECT を新しいタブに入れる（実行はしない）。実行先はそのテーブルがあるデータベース。 */
function openTableTab(target: ActiveTarget, table: TableEntry) {
  const dialect = engineOf(target);
  if (!dialect) {
    activeTab.value.status = msg.value.app.noEngine;
    return;
  }
  openTab(table.name, selectTableSql(table, dialect), target);
}

/**
 * 定義のタブ（テーブル、または関数・プロシージャ）を開いて、定義を取得する。実行先はそれがあるデータベース。
 */
function openDefinitionTab(
  target: ActiveTarget,
  subject: { kind: "table"; table: TableEntry } | { kind: "routine"; routine: RoutineEntry },
) {
  if (!engineOf(target)) {
    activeTab.value.status = msg.value.app.noEngine;
    return;
  }
  // 関数・プロシージャは、同じ名前のもの（PostgreSQL のオーバーロード）をタブで見分けられるよう引数の型を付ける
  const name = subject.kind === "table" ? subject.table.name : routineLabel(subject.routine);
  const tab = openTab(msg.value.app.definitionTitle(name), "", target, { ...subject, load: { status: "loading" } });
  void loadDefinition(tab);
}

/** 定義のタブ（テーブル、または関数・プロシージャ）の定義を取得し直す。ログイン切れなどで失敗したら、ログイン状態に反映する。 */
async function loadDefinition(tab: Tab) {
  const definition = tab.definition;
  if (!definition) return;
  const c = connections.value.find((x) => x.id === tab.target?.connectionId);
  if (!c || !tab.target) {
    definition.load = { status: "error", error: appError(msg.value.app.connectionRemoved) };
    return;
  }
  definition.load = { status: "loading" };
  const database = tab.target.database;
  try {
    if (definition.kind === "table") {
      definition.load = { status: "ok", value: markRaw(await fetchDefinition(c, database, definition.table)) };
    } else {
      definition.load = { status: "ok", value: markRaw(await fetchRoutineDefinition(c, database, definition.routine)) };
    }
  } catch (e) {
    const error = toCommandError(e);
    definition.load = { status: "error", error };
    onAwsError(error, c.profile);
  }
}

/** 結果をファイルに保存している途中。保存のダイアログは一度に 1 つだけ開く。 */
const exporting = ref(false);

/** タブの結果（取得した全行）を、保存のダイアログで選んだファイルに保存する。 */
async function saveResult(tab: Tab, format: ExportFormat) {
  const result = tab.result;
  if (!result || exporting.value) return;
  exporting.value = true;
  try {
    const path = await exportResult(format, exportFileName(tab.title, format), formatResult(result, format, csvFormulaGuard.value));
    // キャンセルしたら、前の保存の結果もそのまま残す
    if (path) tab.saveNotice = { result, path, error: null };
  } catch (e) {
    tab.saveNotice = { result, path: null, error: toCommandError(e) };
  } finally {
    exporting.value = false;
  }
}

async function run(tab: Tab, action: () => Promise<void>) {
  if (running.value) return;
  runningTabId.value = tab.id;
  tab.error = null;
  tab.status = msg.value.run.running;
  try {
    await action();
    // AWS に届いたなら、ターミナルなどでログインし直したということ
    markReached(tabProfile(tab));
  } catch (e) {
    const err = toCommandError(e);
    tab.error = err;
    tab.status = "";
    onAwsError(err, tabProfile(tab));
    // トランザクションが既に終了しているなら、画面の状態も合わせて破棄する
    // （commit() は自分で処理してから投げ直すので、ここでは transactionId が null になっている）
    if (err.kind === "transaction_not_found" && transactionId.value) {
      endTransaction();
      tab.status = msg.value.transaction.discarded;
    }
  } finally {
    runningTabId.value = null;
  }
}

/**
 * 実行する SQL を決める。選択範囲があればその部分、なければカーソル位置の文。
 * Data API は 1 回に 1 文しか実行できないため、エディタ全体はそのまま送らない。
 * 選択範囲に複数の文があるときは、確認をすり抜けないよう実行しない。
 */
function targetSql(tab: Tab, dialect: Dialect): { sql: string } | { error: string } {
  const v = tab.view;
  const text = v ? v.state.doc.toString() : tab.sql;
  const sel = v?.state.selection.main;
  if (sel && !sel.empty) {
    const selected = text.slice(sel.from, sel.to);
    const ranges = splitStatements(selected, dialect);
    if (ranges.length === 0) return { error: msg.value.run.noSql };
    if (ranges.length > 1) return { error: msg.value.run.multiple };
    const range = { from: sel.from + ranges[0].from, to: sel.from + ranges[0].to };
    v?.dispatch({ effects: setExecutedRange.of(range) });
    return { sql: text.slice(range.from, range.to) };
  }
  const range = statementAt(text, sel?.head ?? text.length, dialect);
  if (!range) return { error: msg.value.run.noSql };
  // 実行する文に色を付けて、どこが実行されたか分かるようにする（選択は変えない）
  v?.dispatch({ effects: [setExecutedRange.of(range), EditorView.scrollIntoView(range.from)] });
  return { sql: text.slice(range.from, range.to) };
}

/** 確認ダイアログの状態。reason が null なら閉じている。 */
const confirmState = ref<{ reason: string | null; sql: string }>({ reason: null, sql: "" });
let confirmResolve: ((ok: boolean) => void) | null = null;

function confirmRun(reason: string, statement: string): Promise<boolean> {
  confirmState.value = { reason, sql: statement };
  return new Promise((resolve) => (confirmResolve = resolve));
}

function onConfirmAnswer(ok: boolean) {
  confirmState.value = { reason: null, sql: "" };
  confirmResolve?.(ok);
  confirmResolve = null;
}

/** ほかのタブが実行中かトランザクション中なら、その案内。このタブで実行できるなら null。 */
const busyNotice = computed(() => {
  const busy = busyElsewhere(activeTab.value.id, activity.value);
  if (!busy) return null;
  const title = tabs.value.find((t) => t.id === busy.tabId)?.title ?? "";
  const { toolbar } = msg.value;
  if (busy.reason === "running") return toolbar.busyRunning(title);
  return commitUncertain.value ? toolbar.busyUncertain(title) : toolbar.busyTransaction(title);
});

async function execute() {
  if (running.value || confirmState.value.reason) return;
  // 確認ダイアログを待つ間も同じタブ・同じ接続先で実行するよう、先に取り出しておく
  const tab = activeTab.value;
  // 理由はツールバーに出ている（status に書くと、終わったあとも残ってしまう）
  if (busyElsewhere(tab.id, activity.value)) return;
  // Ctrl+Enter はボタンが押せなくても届くので、ここでも止める（理由は上の警告に出ている）
  if (isLoggedOut(tab)) return;
  const c = configOf(tab);
  if (!c) {
    tab.status = msg.value.app.chooseConnection;
    return;
  }
  const dialect = c.engine;
  if (!dialect) {
    tab.status = msg.value.app.noEngine;
    return;
  }
  if (commitUncertain.value) {
    // トランザクションの中で SELECT すると、コミット前の自分の変更が見えてしまい、
    // コミットできたと誤解しやすい。先に COMMIT をやり直してもらう。
    tab.status = msg.value.run.commitFirst;
    return;
  }
  const target = targetSql(tab, dialect);
  if ("error" in target) {
    tab.status = target.error;
    return;
  }
  const statement = target.sql;
  const pending = tab.result ? changeCount(tab.changes) : 0;
  const reason =
    [
      pending > 0 ? msg.value.run.pendingChanges(pending) : "",
      dangerReason(statement, c.production, dialect) ?? "",
    ]
      .filter(Boolean)
      .join(msg.value.common.sentenceGap) || null;
  if (reason && !(await confirmRun(reason, statement))) {
    tab.view?.dispatch({ effects: setExecutedRange.of(null) });
    tab.status = msg.value.run.cancelled;
    return;
  }
  // 実行したときの実行先を、名前で履歴に残す（後で接続先を消したり名前を変えたりしても、当時のまま読めるように）
  const where = {
    connectionName: connections.value.find((x) => x.id === tab.target?.connectionId)?.name ?? "",
    database: c.database,
    production: c.production,
  };
  const at = new Date().toISOString();
  await run(tab, async () => {
    // 失敗したときに前回の結果を今回のものと誤解しないよう、先に消す
    tab.result = null;
    tab.edit = null;
    tab.changes = emptyChanges();
    let res: QueryResult;
    try {
      res = markRaw(await executeSql(c, statement, transactionId.value, [], isDdl(statement, dialect)));
    } catch (e) {
      recordHistory({ at, sql: statement, target: where, outcome: failureOf(toCommandError(e)) });
      throw e;
    }
    const outcome = outcomeOf(res);
    recordHistory({ at, sql: statement, target: where, outcome });
    showResult(tab, res, statement, c);
    tab.status = outcomeText(outcome);
  });
}

/** 結果をタブに出し、編集できるかを確かめ始める。 */
function showResult(tab: Tab, res: Raw<QueryResult>, sql: string, config: ConnectionConfig) {
  tab.result = res;
  tab.source = { sql, config };
  tab.changes = emptyChanges();
  tab.edit = res.columns.length > 0 ? { status: "checking" } : null;
  if (tab.edit) void prepareEdit(tab, res, sql, config);
}

/**
 * 結果を編集できるかを確かめる。1 つのテーブルからの単純な SELECT なら、テーブルの列（主キーと型）を取得して
 * 結果の列と対応付ける。取得はトランザクションの外で行う（実行中のほかの文と並べて送らないように）。
 */
async function prepareEdit(tab: Tab, res: Raw<QueryResult>, sql: string, config: ConnectionConfig) {
  const dialect = config.engine;
  const done = (edit: EditState) => {
    // 確かめている間に実行し直していたら、古い結果の判定は使わない
    if (tab.result && toRaw(tab.result) === toRaw(res)) tab.edit = edit;
  };
  if (!dialect) return done({ status: "unavailable", reason: msg.value.app.noEngine });
  const select = parseEditableSelect(sql, dialect);
  if ("reason" in select) return done({ status: "unavailable", reason: select.reason });
  try {
    const columns = parseTableColumns(await executeSql(config, tableColumnsSql(select, dialect), null), dialect);
    if ("reason" in columns) return done({ status: "unavailable", reason: columns.reason });
    const target = resolveEditTarget(select, columns, res.columns.length, dialect);
    done("reason" in target ? { status: "unavailable", reason: target.reason } : { status: "ok", target: markRaw(target) });
  } catch (e) {
    const err = toCommandError(e);
    onAwsError(err, tabProfile(tab));
    done({ status: "unavailable", reason: msg.value.run.columnsFailed(err.message) });
  }
}

/**
 * 保存していない編集を捨て、結果を編集できなくする。DB の状態が分からなくなり、同じ編集を保存し直すと
 * 二重に実行されるおそれがあるとき（COMMIT の結果が不明、トランザクションの中で途中まで実行した）に使う。
 */
function lockEdits(tab: Tab, reason: string) {
  tab.changes = emptyChanges();
  tab.edit = { status: "unavailable", reason };
}

/**
 * 失敗した保存のエラー。`executed` は、トランザクションの中で実行済みになった（かもしれない）文の数。
 * `cause` は失敗のしかた: DB に届かなかった（not_processed）・DB がエラーにした（rejected）・
 * 応答が届かず実行されたかどうか分からない（uncertain）・実行できたが対象の行の数が違った（row_count）。
 * 例外: MySQL の UPDATE のあとの、行があるかの確認の SELECT（existsCheck）の応答が届かなかったときは not_processed にする
 * （UPDATE は実行済みで `executed` に数えてあり、「最後の文は実行されたかどうか分かりません」と案内しないため）。
 */
class SaveFailure {
  constructor(
    readonly error: CommandError,
    readonly executed: number,
    readonly cause: CommitFailure | "row_count",
  ) {}
}

/**
 * 結果の編集を保存する。組み立てた SQL を確認してから、まとめて 1 つのトランザクションで実行する
 * （途中で失敗したらロールバックし、何も保存しない）。このタブでトランザクション中なら、その中で実行し、
 * COMMIT / ROLLBACK は利用者に任せる。保存したら、同じ SQL で結果を取り直す。
 */
async function saveEdits() {
  if (running.value || confirmState.value.reason) return;
  const tab = activeTab.value;
  const { result, source, edit } = tab;
  if (!result || !source || edit?.status !== "ok") return;
  if (busyElsewhere(tab.id, activity.value) || isLoggedOut(tab)) return;
  if (commitUncertain.value) {
    tab.status = msg.value.run.commitFirst;
    return;
  }
  const c = configOf(tab);
  // トランザクションは今の実行先のものなので、結果を出したときと実行先が違えば保存しない
  if (!c || !sameConfig(c, source.config) || !c.engine) {
    tab.status = msg.value.saveEdits.targetChanged;
    return;
  }
  const dialect = c.engine;
  const changes = tab.changes;
  const statements = planStatements(edit.target, result, changes, dialect);
  if (statements.length === 0) return;
  const inTransaction = transactionTabId.value === tab.id;
  const { saveEdits: text, common } = msg.value;
  const reason = [
    c.production ? text.confirmProduction : text.confirm,
    inTransaction ? text.confirmInTransaction : text.confirmOwnTransaction,
    text.confirmParameters,
    statements.some((s) => s.existsCheck) ? text.confirmExistsCheck : "",
  ]
    .filter(Boolean)
    .join(common.sentenceGap);
  if (!(await confirmRun(reason, statements.map((s) => `${s.preview};`).join("\n")))) {
    tab.status = text.cancelled;
    return;
  }
  // 確認している間に実行し直したり編集を破棄したりして、結果や編集が変わっていたら、確認した内容と違うので実行しない
  // （編集の中身は ResultTable がその場で書き換えるが、確認のダイアログの間は編集できない）
  const currentConfig = configOf(tab);
  if (
    tab.result !== result ||
    tab.changes !== changes ||
    running.value ||
    !currentConfig ||
    !sameConfig(currentConfig, c)
  ) {
    tab.status = text.changedWhileConfirming;
    return;
  }

  await run(tab, async () => {
    tab.status = text.saving;
    const runAll = async (id: string) => {
      for (const [index, s] of statements.entries()) {
        let rows: number;
        try {
          rows = (await executeSql(c, s.sql, id, s.parameters)).numberOfRecordsUpdated;
        } catch (e) {
          const error = toCommandError(e);
          // 通信エラーなどで応答だけが失われたときは、DB で実行されたものとして数える（保存し直して二重にしないように）。
          // 実行されたかどうかの分け方は、COMMIT のエラーと同じ
          const cause = classifyCommitError(error);
          throw new SaveFailure(error, cause === "uncertain" ? index + 1 : index, cause);
        }
        if (rows === 0 && s.existsCheck) {
          // ここからはこの文は実行済み
          try {
            rows = (await executeSql(c, s.existsCheck.sql, id, s.existsCheck.parameters)).rows.length;
          } catch (e) {
            const error = toCommandError(e);
            // 実行されたかどうか分からないのは読み取りの SELECT で、UPDATE は実行済みと分かっている。
            // 「最後の文は実行されたかどうか分かりません」と案内しないよう、届かなかった扱いにする
            const cause = classifyCommitError(error);
            throw new SaveFailure(error, index + 1, cause === "uncertain" ? "not_processed" : cause);
          }
        }
        if ((s.expectOneRow || s.existsCheck) && rows !== 1) {
          // この文は実行済み（対象の行の数が違っただけ）
          const error = appError(text.rowCount(rows, s.preview), text.rowCountHint);
          throw new SaveFailure(error, index + 1, "row_count");
        }
      }
    };

    if (inTransaction) {
      const id = transactionId.value;
      if (!id) return;
      try {
        await runAll(id);
      } catch (e) {
        if (!(e instanceof SaveFailure)) throw e;
        const { error, executed, cause } = e;
        if (error.kind === "transaction_not_found") {
          // トランザクションは終わっていて（run() が画面の状態も破棄する）、その中の変更はすべて取り消されている
          throw appendHint(error, text.transactionGone);
        }
        const notes = [text.notConfirmed];
        if (executed > 0) {
          // 編集を残すと、保存し直したときに実行済みの文がもう一度送られる
          lockEdits(tab, text.lockedPartial);
          notes.push(text.partial(executed, cause === "uncertain"));
        }
        if (cause === "rejected" && c.engine === "postgresql") {
          notes.push(text.rollbackPostgres);
        } else if (cause === "rejected") {
          // MySQL もデッドロックなどではトランザクション全体を取り消すので、続いているとは言い切れない
          notes.push(text.rollbackMysql);
        } else if (executed > 0) {
          notes.push(text.rollback);
        } else {
          notes.push(text.nothingExecuted);
        }
        throw appendHint(error, notes.join(common.sentenceGap));
      }
    } else {
      const id = await beginTransaction(c);
      try {
        await runAll(id);
      } catch (e) {
        const err = e instanceof SaveFailure ? e.error : toCommandError(e);
        let note = text.rolledBack;
        try {
          await rollbackTransaction(c, id);
        } catch {
          note = text.willRollBack;
        }
        throw appendHint(err, note);
      }
      try {
        await commitTransaction(c, id);
      } catch (e) {
        const err = toCommandError(e);
        if (err.kind === "transaction_not_found") throw appendHint(err, text.timedOut);
        const failure = classifyCommitError(err);
        if (failure === "uncertain") {
          // コミット済みのこともあるので、同じ編集をもう一度保存できないようにする（INSERT が二重になるのを防ぐ）
          lockEdits(tab, text.lockedUncertain);
          throw appendHint(err, text.uncertain);
        }
        let note = text.notSaved;
        if (failure === "not_processed") {
          try {
            await rollbackTransaction(c, id);
          } catch {
            note = text.notSavedWillRollBack;
          }
        }
        throw appendHint(err, note);
      }
    }

    const saved = text.saved(statements.length, inTransaction);
    tab.changes = emptyChanges();
    tab.status = saved;
    // 取り直しは確認なしで実行するので、確認が要る SQL なら実行しない（ふつうは編集できる SELECT なので該当しない）
    if (dangerReason(source.sql, c.production, dialect)) {
      tab.edit = { status: "unavailable", reason: text.notRefetched };
      return;
    }
    try {
      const res = markRaw(await executeSql(c, source.sql, inTransaction ? transactionId.value : null));
      showResult(tab, res, source.sql, c);
      tab.status = saved;
    } catch (e) {
      tab.edit = { status: "unavailable", reason: text.refetchFailed };
      throw appendHint(toCommandError(e), text.refetchFailedNote(saved));
    }
  });
}

function begin() {
  const tab = activeTab.value;
  if (isLoggedOut(tab)) return;
  const c = configOf(tab);
  if (!c) {
    tab.status = msg.value.app.chooseConnection;
    return;
  }
  // トランザクション中は接続先を編集できないので、エンジンが未設定のまま BEGIN すると SQL を実行できなくなる。
  if (!c.engine) {
    tab.status = msg.value.app.noEngine;
    return;
  }
  return run(tab, async () => {
    startTransaction(await beginTransaction(c), tab.id);
    tab.status = msg.value.transaction.started;
  });
}

/** エラーの対処方法の後ろに、説明を 1 行足す。 */
function appendHint(err: CommandError, text: string): CommandError {
  return { ...err, hint: (err.hint ? err.hint + "\n" : "") + text };
}

// Data API のトランザクションは 3 分間操作がないと自動でロールバックされる。
// 終了済みのエラー（transaction_not_found）なら run() が画面の状態を破棄する。
function commit() {
  const tab = transactionTab.value;
  if (!tab || isLoggedOut(tab)) return;
  return run(tab, async () => {
    const id = transactionId.value;
    // トランザクションのタブは実行先を切り替えられないので、接続先は BEGIN したときのまま
    const c = configOf(tab);
    if (!id || !c) return;
    const retried = commitUncertain.value;
    try {
      const res = await commitTransaction(c, id);
      endTransaction();
      tab.status = res || msg.value.transaction.committed;
    } catch (e) {
      const err = toCommandError(e);
      if (err.kind === "transaction_not_found") {
        // 前回の COMMIT が実は成功していた場合も、3 分の時間切れでロールバックされた場合もここに来る
        endTransaction();
        throw {
          ...err,
          hint: retried
            ? msg.value.transaction.commitGone
            : err.hint,
        };
      }
      const failure = classifyCommitError(err);
      if (failure === "rejected") {
        // DB が COMMIT を拒否した（遅延制約の違反など）。PostgreSQL では失敗した COMMIT は
        // ロールバックになる。残っていても 3 分後に自動でロールバックされる
        endTransaction();
      } else if (failure === "uncertain") {
        // 通信エラーなどでは、サーバー側でコミット済みのことがある（COMMIT は自動で再送しない）
        markTransaction("commitUncertain");
      }
      // not_processed なら COMMIT は実行されておらず、トランザクションは続いている（状態は変えない）
      throw appendHint(err, commitFailureNote(failure, retried));
    }
  });
}

function rollback() {
  const tab = transactionTab.value;
  if (!tab || isLoggedOut(tab)) return;
  return run(tab, async () => {
    const id = transactionId.value;
    const c = configOf(tab);
    if (!id || !c) return;
    try {
      const wasUncertain = commitUncertain.value;
      const res = await rollbackTransaction(c, id);
      endTransaction();
      tab.status = (res || msg.value.transaction.rolledBack) + (wasUncertain ? msg.value.transaction.rolledBackAfterUncertain : "");
    } catch (e) {
      const err = toCommandError(e);
      if (err.kind === "transaction_not_found" && commitUncertain.value) {
        // 前回の COMMIT が実は成功していた場合もここに来る。取り消せたと誤解させない
        endTransaction();
        throw {
          ...err,
          hint: msg.value.transaction.rollbackGone,
        };
      }
      if (err.kind !== "transaction_not_found") {
        // SSO 切れや通信エラーでは、トランザクションはまだ続いている（3 分後に自動でロールバックされる）
        markTransaction("rollbackFailed");
        throw appendHint(err, msg.value.transaction.rollbackFailed(commitUncertain.value));
      }
      throw err;
    }
  });
}

/** ログインのダイアログで扱っているプロファイル（空は既定のプロファイル）と、結果を表示するタブ。null なら閉じている。 */
const loginRequest = ref<{ profile: string; tab: Tab } | null>(null);
/** ブラウザでのログインを待っているプロファイル。null ならログイン中ではない。 */
const loggingInProfile = ref<string | null>(null);
const loggingIn = computed(() => loggingInProfile.value !== null);

/** プロファイルごとのログイン状態。まだ確かめていないプロファイルは、起動時と接続先を追加したときに確かめる。 */
const { loginStatuses, isLoggedOut: isProfileLoggedOut, setLoginStatus, markReached, onAwsError, recheckProfiles, recheckLoggedOut } =
  useLoginStatus(() => connections.value.map((c) => c.profile));

/** タブの実行先のプロファイルが未ログインなら true。AWS に問い合わせる操作を押せなくする。 */
function isLoggedOut(tab: Tab | null): boolean {
  return isProfileLoggedOut(tab && tabProfile(tab));
}
const activeLoggedOut = computed(() => isLoggedOut(activeTab.value));

/** 左のツリーの状態。データベースの一覧は、実行先のデータベースの選択肢にも使う。 */
const treeState = createTreeState();

// 接続先が削除されたり、つなぎ先（プロファイル・リージョン・ARN）やエンジンが変わったりしたら、一覧を取り直す。
// 下の「選択肢の取得」より先に登録して、古い一覧を捨ててから取得させる。
let fingerprints = new Map<string, string>();
watch(
  () => connections.value.map((c) => [c.id, connectionKey(c) + c.engine] as const),
  (list) => {
    const current = new Map(list);
    for (const [id, fingerprint] of fingerprints) if (current.get(id) !== fingerprint) forget(treeState, id);
    fingerprints = current;
  },
  { immediate: true },
);

/** ツリーや選択肢の一覧の取得が失敗したら、ログイン状態に反映する（警告を出し、ログインし直したら取り直すように）。 */
function onLoadFailed(connectionId: string, error: CommandError) {
  const profile = connections.value.find((c) => c.id === connectionId)?.profile ?? null;
  onAwsError(error, profile);
}

// 実行先の接続先が決まったら、データベースの選択肢のために一覧を取得する（未ログインなら取得しない）。
// 失敗していたら、ログインし直したときなどに取り直す
watch(
  () => {
    const c = activeConnection.value;
    // ログイン状態を確かめ終わってから取得する（未ログインなのに問い合わせないように）
    const ready = c && loginStatuses[c.profile] !== "checking" && !activeLoggedOut.value;
    return c && ready ? `${c.id}\n${connectionKey(c)}\n${c.engine}` : null;
  },
  (key) => {
    const c = activeConnection.value;
    if (key && c) {
      void ensureLoaded(treeState.databases, c.id, () => fetchDatabases(c), (error) => onLoadFailed(c.id, error));
    }
  },
  { immediate: true },
);

// 実行先のデータベースが決まったら、SQL エディタの補完のためにカラムの一覧を取得する（未ログインなら取得しない）。
// データベースを指定しないときは取得しない（MySQL ではテーブルを特定できないため）
watch(
  () => {
    const c = activeConnection.value;
    const database = active.value?.database ?? "";
    const ready = c && database && loginStatuses[c.profile] !== "checking" && !activeLoggedOut.value;
    return c && ready ? `${c.id}\n${connectionKey(c)}\n${c.engine}\n${database}` : null;
  },
  (key) => {
    const c = activeConnection.value;
    const database = active.value?.database ?? "";
    if (key && c) {
      const columnsKey = tableKey(c.id, database);
      void ensureLoaded(treeState.columns, columnsKey, () => fetchColumns(c, database), (error) => onLoadFailed(c.id, error));
    }
  },
  { immediate: true },
);

/** タブの実行先の補完に使うカラムの一覧。未取得・取得中・失敗なら null。 */
function tabColumns(tab: Tab) {
  const database = tab.target?.database;
  if (!tab.target || !database) return null;
  const load = treeState.columns[tableKey(tab.target.connectionId, database)]?.load;
  return load?.status === "ok" ? load.value : null;
}

// 各タブのエディタの言語設定（キーワードの方言と、テーブル名・カラム名の補完）を、そのタブの実行先に合わせて切り替える。
// 実行先のエンジンとカラムの一覧が変わったときだけ設定し直す
/** SQL の言語設定（色分けと補完）。タブごとに、実行先に合わせて切り替える。 */
const language = new Compartment();
const appliedLanguage = new WeakMap<EditorView, { dialect: Dialect | ""; columns: object | null }>();
watch(
  () =>
    tabs.value.map((tab) => {
      const dialect = engineOf(tab.target);
      return { view: tab.view, dialect, columns: tabColumns(tab) };
    }),
  (list) => {
    for (const { view, dialect, columns } of list) {
      if (!view) continue;
      const applied = appliedLanguage.get(view);
      if (applied && applied.dialect === dialect && applied.columns === columns) continue;
      appliedLanguage.set(view, { dialect, columns });
      view.dispatch({ effects: language.reconfigure(sqlLanguage(dialect, columns)) });
    }
  },
  { immediate: true },
);

/** 実行先のデータベースの選択肢。一覧にない今のデータベースも含める（一覧の取得前や、システム用を隠しているとき）。 */
const databaseChoices = computed(() => {
  const c = activeConnection.value;
  if (!c) return [];
  const load = treeState.databases[c.id]?.load;
  const names = load?.status === "ok" ? load.value : [];
  return choicesOf(visibleDatabases(names, includeSystem.value, c.engine), active.value?.database ?? "");
});
const databaseLoad = computed(() => (activeConnection.value ? treeState.databases[activeConnection.value.id]?.load : undefined));

function selectDatabase(database: string) {
  const c = activeConnection.value;
  if (c && !locked.value) activeTab.value.target = { connectionId: c.id, database };
}
const transactionLoggedOut = computed(() => isLoggedOut(transactionTab.value));


/** ログアウトの確認ダイアログで扱っているプロファイルと、そのログインの方法。null なら閉じている。 */
const logoutRequest = ref<{ profile: string; method: "sso" | "console" } | null>(null);
const loggingOut = ref(false);

/** ツリーの「⋯」→「ログアウト」。確認のダイアログを開く。 */
async function requestLogout(id: string) {
  const c = connections.value.find((x) => x.id === id);
  // 実行中やトランザクション中は「⋯」メニューを開けないが、念のためここでも止める（COMMIT できなくならないように）
  if (!c || connectionsLocked.value || logoutRequest.value) return;
  const method = await profileLoginMethod(c.profile).catch(() => null);
  if (!method) {
    activeTab.value.status = msg.value.logout.notApplicable;
    return;
  }
  logoutRequest.value = { profile: c.profile, method };
}

async function onLogoutAnswer(ok: boolean) {
  const request = logoutRequest.value;
  if (!request || loggingOut.value) return;
  if (!ok) {
    logoutRequest.value = null;
    return;
  }
  const tab = activeTab.value;
  loggingOut.value = true;
  try {
    await awsLogout(request.profile);
    setLoginStatus(request.profile, "logged_out");
    // ログアウトはほかのプロファイルに効くことがある（SSO はすべての SSO のプロファイル）ので、
    // ほかの接続先のプロファイルもすべて確かめ直す
    recheckProfiles([...new Set(connections.value.map((c) => c.profile))].filter((p) => p !== request.profile));
    tab.status = msg.value.logout.done;
  } catch (e) {
    tab.status = msg.value.logout.failed(toCommandError(e).message);
  } finally {
    loggingOut.value = false;
    logoutRequest.value = null;
  }
}
// ターミナルなどでログインし直したときのために、アプリの画面に戻ったら未ログインのプロファイルを確かめ直す
// （「確かめています」にはしない。確かめる間にボタンが押せるようにならないように）
onMounted(() => window.addEventListener("focus", recheckLoggedOut));
onBeforeUnmount(() => window.removeEventListener("focus", recheckLoggedOut));

/** タブの実行先の接続先のプロファイル。実行先がなければ null。 */
function tabProfile(tab: Tab): string | null {
  return connections.value.find((c) => c.id === tab.target?.connectionId)?.profile ?? null;
}

/** ログインのダイアログを開く。ログインはダイアログの「ログイン」で始める。 */
function requestLogin(tab: Tab, profile: string) {
  if (loginRequest.value) return;
  loginRequest.value = { profile, tab };
}

/** AWS CLI でブラウザからログインする。SQL は自動では再実行しない。 */
async function startLogin() {
  const request = loginRequest.value;
  if (!request || loggingIn.value) return;
  const { profile, tab } = request;
  loggingInProfile.value = profile;
  try {
    const outcome = await awsLogin(profile);
    if (outcome === "logged_in") {
      setLoginStatus(profile, "logged_in");
      // 消すのは、このプロファイルのログイン切れのエラーだけ（COMMIT の結果が不明などの案内は残す）
      if (isLoginErrorFor(tab.error, profile)) tab.error = null;
      tab.status = msg.value.login.done;
    } else {
      tab.status = msg.value.login.aborted;
    }
  } catch (e) {
    const err = toCommandError(e);
    // ほかのエラー（COMMIT の結果が不明など）の案内は消さず、ログインの失敗は status に出す
    if (!tab.error || isLoginErrorFor(tab.error, profile)) {
      tab.error = err;
      tab.status = "";
    } else {
      tab.status = msg.value.login.failed(err.message);
    }
  } finally {
    loggingInProfile.value = null;
    closeLoginDialog();
  }
}

function closeLoginDialog() {
  loginRequest.value = null;
}

/** SQL の実行履歴（新しい順）。履歴は丸ごと置き換えて更新する。 */
const history = shallowRef<HistoryEntry[]>(loadHistory(localStorage));
const historyOpen = ref(false);
/** 最後に履歴を端末に保存しようとして失敗した。履歴のダイアログで知らせる。 */
const historySaveFailed = ref(false);

function saveHistory(entries: HistoryEntry[]) {
  history.value = entries;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
    historySaveFailed.value = false;
  } catch {
    // 端末の保存領域（数 MB）を超えたとき。この起動の間は画面の中に残り、次に保存できたときに書き込まれる
    historySaveFailed.value = true;
  }
}

function recordHistory(entry: Omit<HistoryEntry, "id" | "truncated">) {
  saveHistory(addHistory(history.value, { id: crypto.randomUUID(), ...entry }));
}

/** 履歴・お気に入りの SQL で中身を置き換えるエディタ。定義のタブ（とエディタの準備前）は null で、新しいタブに入れる。 */
const insertEditor = computed(() => (activeTab.value.definition ? null : (activeTab.value.view ?? null)));
/** 履歴・お気に入りの SQL を選んだときに、置き換えてよいかを確かめる（エディタに SQL が書いてある）。 */
const insertNeedsConfirm = computed(() => !!insertEditor.value && activeTab.value.sql.trim() !== "");

/**
 * 今のタブのエディタの中身を、履歴・お気に入りの SQL で置き換える。実行はしない（Ctrl+Z で元に戻せる）。
 * 定義のタブを開いているときは、そのタブの実行先で新しいクエリのタブを開いて入れる。
 */
function insertSql(sql: string) {
  historyOpen.value = false;
  favoritesOpen.value = false;
  const tab = activeTab.value;
  const view = insertEditor.value;
  if (!view) {
    openTab(newTabTitle(tabs.value), sql, tab.target ? { ...tab.target } : null);
    return;
  }
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: sql }, selection: { anchor: sql.length } });
}

/** SQL のお気に入り（新しく登録したものが先頭）。丸ごと置き換えて更新する。 */
const favorites = shallowRef<Favorite[]>(loadFavorites(localStorage));
const favoritesOpen = ref(false);
/** お気に入りのダイアログで、最後の変更（名前の変更・削除）を保存できなかった理由。 */
const favoritesError = ref<string | null>(null);
/** 登録しようとしている SQL。null なら登録のダイアログは閉じている。 */
const favoriteDraft = ref<string | null>(null);
/**
 * 登録のダイアログをツールバーから開いた（閉じ終わったらエディタにフォーカスを戻す）。
 * 履歴の ☆ から開いたときは、閉じると ☆ にフォーカスが戻るのでそのままにする。
 */
let favoriteFromToolbar = false;
/** お気に入りに登録できなかった理由。 */
const favoriteSaveError = ref<string | null>(null);
/** お気に入りに登録してある SQL（履歴で ☆ を塗りつぶす）。 */
const favoriteSqls = computed(() => new Set(favorites.value.map((f) => f.sql)));

/**
 * お気に入りを端末に保存する。保存できなければ変更しない（登録したつもりで消えることがないように）。
 * @returns 保存できた
 */
function saveFavorites(next: Favorite[]): boolean {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  favorites.value = next;
  return true;
}

function openFavorites() {
  favoritesError.value = null;
  favoritesOpen.value = true;
}

function openFavoriteSave(sql: string, fromToolbar: boolean) {
  favoriteSaveError.value = null;
  favoriteFromToolbar = fromToolbar;
  favoriteDraft.value = sql;
}

/** 今のタブの SQL をお気に入りに登録する。範囲を選んでいればその部分、なければエディタ全体。 */
function favoriteFromEditor() {
  const view = insertEditor.value;
  if (!view) return;
  const selection = view.state.selection.main;
  const sql = selection.empty ? view.state.doc.toString() : view.state.sliceDoc(selection.from, selection.to);
  if (sql.trim() !== "") openFavoriteSave(sql, true);
}

function onFavoriteSave(name: string) {
  const sql = favoriteDraft.value;
  if (sql === null) return;
  if (!saveFavorites(addFavorite(favorites.value, { id: crypto.randomUUID(), name, sql }))) {
    favoriteSaveError.value = msg.value.app.favoritesSaveFailed;
    return;
  }
  favoriteDraft.value = null;
}

function onFavoriteSaveClosed() {
  if (favoriteFromToolbar) focusEditorAfterDialog();
}

function onFavoriteRename(id: string, name: string) {
  favoritesError.value = saveFavorites(renameFavorite(favorites.value, id, name)) ? null : msg.value.app.favoritesSaveFailed;
}

function onFavoriteRemove(id: string) {
  favoritesError.value = saveFavorites(removeFavorite(favorites.value, id)) ? null : msg.value.app.favoritesSaveFailed;
}

/**
 * ログイン・ログアウト・履歴・お気に入り（一覧と、ツールバーから開いた登録）のダイアログが閉じ終わったら、エディタにフォーカスを戻す
 * （押したボタンがログインで消えていることや、履歴・お気に入りの SQL を入れたあとすぐに編集したいことがあるため）。
 * 閉じる前はダイアログの外にフォーカスを移せず、閉じると開く前の要素にフォーカスが戻るので、閉じたあとに移す。
 */
function focusEditorAfterDialog() {
  activeTab.value.view?.focus();
}

/** ツリーの接続先の「ログイン」。結果は今のタブに表示する。 */
function loginConnection(id: string) {
  const c = connections.value.find((x) => x.id === id);
  if (c) requestLogin(activeTab.value, c.profile);
}

/** ROLLBACK できないときに、画面側のトランザクションの状態だけを破棄する。 */
function discardTransaction() {
  const tab = transactionTab.value;
  // COMMIT の結果が不明なら、コミット済みのことがある。その案内（tab.error）は消さずに残す
  const uncertain = commitUncertain.value;
  endTransaction();
  if (!tab) return;
  if (uncertain) {
    // 残っているエラー（ログイン切れや ROLLBACK の失敗）の案内は、もうできない操作を勧めていることがあるので置き換える
    tab.error = appError(
      msg.value.transaction.discardedUncertain,
      msg.value.transaction.discardedUncertainHint,
    );
    tab.status = msg.value.transaction.discarded;
    return;
  }
  tab.error = null;
  tab.status = msg.value.transaction.discardedNote;
}

/**
 * 整形に失敗して出した案内（shown）と、その前の状態表示（before）。タブの id ごとに持つ。
 * 整形に成功したとき、案内がまだ出ていれば前の表示に戻す（実行結果の概要などを消さないように）。
 */
const formatErrors = new Map<string, { shown: string; before: string }>();

/** 今のタブで実行中は、整形できない（結果を待つ間の「実行中…」の表示を、整形の案内で消さないように）。 */
const formatDisabled = computed(() => runningTabId.value === activeTab.value.id);

/**
 * 今のタブの SQL を整形する。範囲を選んでいればその部分だけ、なければエディタ全体を整形する。
 * 書き方は実行先のエンジンに合わせる（実行先がなければ標準 SQL）。Ctrl+Z で元に戻せる。
 */
function formatEditor() {
  const tab = activeTab.value;
  const view = tab.view;
  if (!view || formatDisabled.value) return;
  const selection = view.state.selection.main;
  const { from, to } = selection.empty ? { from: 0, to: view.state.doc.length } : selection;
  const text = view.state.sliceDoc(from, to);
  if (!text.trim()) return;
  const dialect = engineOf(tab.target);
  // 前に整形できなかったときの案内が、まだ出ていればそれ（ほかの表示に変わっていたら使わない）
  const last = formatErrors.get(tab.id);
  const previous = last && last.shown === tab.status ? last : null;
  let formatted: string;
  try {
    formatted = formatSql(text, dialect);
  } catch (e) {
    const shown = formatErrorText(e, { dialect, selected: !selection.empty, hasTarget: tab.target !== null });
    formatErrors.set(tab.id, { shown, before: previous?.before ?? tab.status });
    tab.status = shown;
    return;
  }
  if (previous) tab.status = previous.before;
  formatErrors.delete(tab.id);
  view.dispatch({ changes: { from, to, insert: formatted }, selection: { anchor: from, head: from + formatted.length } });
  view.focus();
}

const isMac = /Mac/i.test(navigator.platform);
// Ctrl+Enter（Mac は Cmd+Enter）で実行する
const runShortcut = isMac ? "Cmd+Enter" : "Ctrl+Enter";
// Shift+Alt+F（VS Code と同じ。Mac は Shift+Option+F）で整形する
const formatShortcut = isMac ? "Shift+Option+F" : "Shift+Alt+F";
const extensions = [
  language.of(sqlLanguage("", null)),
  editorTheme,
  executedHighlight,
  Prec.highest(
    keymap.of([
      {
        key: "Mod-Enter",
        run: () => {
          execute();
          return true;
        },
      },
      {
        key: "Shift-Alt-f",
        run: () => {
          formatEditor();
          return true;
        },
      },
    ]),
  ),
];
</script>

<template>
  <div
    ref="layoutElement"
    class="layout"
    :class="{ production }"
    :style="{ gridTemplateColumns: `${treeWidth}px 1fr` }"
  >
    <ConnectionTree
      :connections="connections"
      :active="active"
      :connections-locked="connectionsLocked"
      :in-transaction="transactionId !== null"
      :logging-in-profile="loggingInProfile"
      :login-statuses="loginStatuses"
      :state="treeState"
      @open-query="openQueryTab"
      @add="addConnection"
      @edit="editConnection"
      @remove="removeConnection"
      @open-table="openTableTab"
      @open-definition="(target, table) => openDefinitionTab(target, { kind: 'table', table })"
      @open-routine="(target, routine) => openDefinitionTab(target, { kind: 'routine', routine })"
      @login="loginConnection"
      @logout="requestLogout"
      @load-failed="onLoadFailed"
    />
    <div
      class="tree-splitter"
      role="separator"
      aria-orientation="vertical"
      :aria-label="msg.app.treeWidth"
      :aria-valuenow="treeWidth"
      tabindex="0"
      :title="msg.app.treeWidthTitle"
      :style="{ left: `${treeWidth - 3}px` }"
      @pointerdown.prevent="startTreeResize"
      @keydown.left.prevent="setTreeWidth(treeWidth - 20)"
      @keydown.right.prevent="setTreeWidth(treeWidth + 20)"
    />
    <main ref="appElement" class="app">
      <nav class="tabs" :aria-label="msg.tabs.list">
        <div ref="tabsElement" class="tab-list">
          <div
            v-for="tab in tabs"
            :key="tab.id"
            class="tab"
            :class="{ current: tab.id === activeTab.id }"
          >
            <button
              type="button"
              class="tab-title"
              :aria-current="tab.id === activeTab.id ? 'page' : undefined"
              :title="msg.tabs.tooltip(tab.title, targetLocation(tab))"
              @click="activeTabId = tab.id"
              @contextmenu.prevent="tabMenu?.open(tab.id, $event)"
            >
              <span v-if="tab.id === transactionTabId" class="mark tx">
                {{ commitUncertain ? msg.tabs.commitUncertain : msg.tabs.inTransaction }}
              </span>
              <span v-else-if="tab.id === runningTabId" class="mark"><Loader class="size-3 animate-spin" />{{ msg.tabs.running }}</span>
              <Badge v-if="isProductionTab(tab)" variant="destructive" class="h-4 px-1.5 text-[10px]">{{ msg.common.production }}</Badge>
              <span class="name">{{ tab.title }}</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="mr-1.5 text-muted-foreground"
              :disabled="isTabBusy(tab.id, activity)"
              :aria-label="msg.tabs.closeNamed(tab.title)"
              :title="
                tab.id === transactionTabId
                  ? msg.tabs.lockedByTransaction
                  : tab.id === runningTabId
                    ? msg.tabs.lockedByRunning
                    : msg.common.close
              "
              @click="closeTab(tab)"
            >
              <X />
            </Button>
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" :title="msg.tabs.add" :aria-label="msg.tabs.add" @click="addTab">
          <Plus />
        </Button>
        <Button variant="ghost" size="sm" class="ml-auto" :title="msg.tabs.historyTitle" @click="historyOpen = true">
          <History />{{ msg.tabs.history }}
        </Button>
        <Button variant="ghost" size="sm" :title="msg.tabs.favoritesTitle" @click="openFavorites">
          <Star />{{ msg.tabs.favorites }}
        </Button>
        <SettingsDialog />
        <Button
          variant="ghost"
          size="icon-sm"
          :title="isDark ? msg.app.toLight : msg.app.toDark"
          :aria-label="isDark ? msg.app.toLight : msg.app.toDark"
          @click="toggleDark()"
        >
          <Sun v-if="isDark" />
          <Moon v-else />
        </Button>
      </nav>

      <TableDefinitionView
        v-if="activeTab.definition?.kind === 'table'"
        :key="activeTab.id"
        :table="activeTab.definition.table"
        :location="targetLocation(activeTab)"
        :load="activeTab.definition.load"
        @reload="loadDefinition(activeTab)"
      />
      <RoutineDefinitionView
        v-else-if="activeTab.definition?.kind === 'routine'"
        :key="activeTab.id"
        :routine="activeTab.definition.routine"
        :location="targetLocation(activeTab)"
        :load="activeTab.definition.load"
        @reload="loadDefinition(activeTab)"
      />
      <template v-else>
        <div v-if="activeLoggedOut" class="notice-banner login-notice" role="alert">
          <TriangleAlert class="size-4 shrink-0" />
          <span class="min-w-0 flex-1">{{ msg.target.loggedOut }}</span>
          <Button
            variant="outline"
            size="xs"
            :disabled="loggingIn"
            @click="activeConnection && requestLogin(activeTab, activeConnection.profile)"
          >
            <Loader v-if="loggingIn" class="animate-spin" />
            <LogIn v-else />
            {{ loggingIn ? msg.common.loggingIn : msg.common.login }}
          </Button>
        </div>
        <!-- 接続先だけを選んでいると、テーブル名だけの SQL は「データベースが選ばれていない」エラーになる。
             未ログイン（一覧を取得できない）やトランザクション中（切り替えられない）は、選べないので出さない -->
        <div
          v-if="activeConnection && !active?.database && !activeLoggedOut && transactionTabId !== activeTab.id"
          class="notice-banner database-notice"
        >
          <Info class="size-4 shrink-0" />
          <span class="min-w-0 flex-1">{{ msg.target.noDatabase }}</span>
        </div>
        <div class="target" :title="conn?.resourceArn ?? ''">
          <span class="label">{{ msg.target.label }}</span>
          <template v-if="activeConnection">
            <strong>{{ activeConnection.name }}</strong>
            <span class="slash">/</span>
            <select
              class="database-select"
              :aria-label="msg.target.database"
              :value="active?.database ?? ''"
              :disabled="locked"
              :title="
                locked
                  ? msg.target.locked
                  : databaseLoad?.status === 'error'
                    ? msg.target.databasesFailed(databaseLoad.error.message)
                    : ''
              "
              @change="selectDatabase(($event.target as HTMLSelectElement).value)"
            >
              <option value="">{{ msg.common.noDatabase }}</option>
              <option v-for="name in databaseChoices" :key="name" :value="name">{{ name }}</option>
              <option v-if="databaseLoad?.status === 'loading'" disabled>{{ msg.common.loading }}</option>
            </select>
          </template>
          <span v-else class="none">{{ msg.app.chooseConnection }}</span>
        </div>

        <div class="toolbar">
          <Button
            size="sm"
            :disabled="running || busyNotice !== null || activeLoggedOut"
            :title="busyNotice ?? (activeLoggedOut ? msg.app.notLoggedIn : msg.toolbar.runTitle)"
            @click="execute"
          >
            <Play />{{ msg.toolbar.run }}
            <kbd>{{ runShortcut }}</kbd>
          </Button>
          <!-- ショートカットは title だけに出す（ツールバーが狭い画面でも収まるように） -->
          <Button
            variant="outline"
            size="sm"
            :disabled="formatDisabled"
            :title="formatDisabled ? msg.toolbar.formatDisabled : msg.toolbar.formatTitle(formatShortcut)"
            @click="formatEditor"
          >
            <WandSparkles />{{ msg.toolbar.format }}
          </Button>
          <!-- アイコンだけにする（ツールバーが狭い画面でも、BEGIN などが押し出されないように） -->
          <Button
            variant="outline"
            size="icon-sm"
            :aria-label="msg.toolbar.addFavorite"
            :disabled="activeTab.sql.trim() === ''"
            :title="activeTab.sql.trim() === '' ? msg.favorites.noSql : msg.toolbar.addFavoriteTitle"
            @click="favoriteFromEditor"
          >
            <Star />
          </Button>
          <span class="sep" />
          <Button
            v-if="!transactionId"
            variant="outline"
            size="sm"
            :disabled="running || activeLoggedOut"
            :title="busyNotice ?? (activeLoggedOut ? msg.app.notLoggedIn : '')"
            @click="begin"
          >
            BEGIN
          </Button>
          <template v-else-if="transactionTabId === activeTab.id">
            <Button
              :variant="commitUncertain ? 'default' : 'outline'"
              size="sm"
              :disabled="running || transactionLoggedOut"
              :title="transactionLoggedOut ? msg.app.notLoggedIn : ''"
              @click="commit"
            >
              <Check />COMMIT
            </Button>
            <Button
              variant="outline"
              size="sm"
              :disabled="running || transactionLoggedOut"
              :title="transactionLoggedOut ? msg.app.notLoggedIn : ''"
              @click="rollback"
            >
              <Undo2 />ROLLBACK
            </Button>
            <!-- 未ログインで ROLLBACK を押せないときも、ログインできなければ抜けられるように出す -->
            <Button
              v-if="rollbackFailed || transactionLoggedOut"
              variant="outline"
              size="sm"
              :disabled="running"
              :title="msg.toolbar.discardTitle"
              @click="discardTransaction"
            >
              {{ msg.toolbar.discard }}
            </Button>
            <span class="tx">{{ commitUncertain ? msg.toolbar.commitUncertain : msg.toolbar.inTransaction }}</span>
          </template>
          <span v-if="busyNotice" class="tx" :title="busyNotice">{{ busyNotice }}</span>
          <span class="status" :title="activeTab.status">{{ activeTab.status }}</span>
        </div>
      </template>

      <!-- エディタはテーブル定義のタブを開いている間も残す（元に戻す履歴やカーソルの位置を消さないように） -->
      <Codemirror
        v-for="tab in queryTabs"
        v-show="tab.id === activeTab.id"
        :key="tab.id"
        v-model="tab.sql"
        :extensions="extensions"
        :style="{ height: `${editorHeight}px` }"
        @ready="({ view: v }) => onEditorReady(tab, v)"
      />
      <template v-if="!activeTab.definition">
        <div
          class="splitter"
          role="separator"
          aria-orientation="horizontal"
          :aria-label="msg.app.editorHeight"
          :aria-valuenow="editorHeight"
          tabindex="0"
          :title="msg.app.editorHeightTitle"
          @pointerdown.prevent="startResize"
          @keydown.up.prevent="setEditorHeight(editorHeight - 20)"
          @keydown.down.prevent="setEditorHeight(editorHeight + 20)"
        />

        <div v-if="activeTab.error" class="error" role="alert">
          <CircleAlert class="size-4 shrink-0" />
          <div class="min-w-0">
            <p v-if="activeTab.error.hint" class="hint">{{ activeTab.error.hint }}</p>
            <p class="message">{{ activeTab.error.message }}</p>
            <Button
              v-if="activeTab.error.login"
              variant="outline"
              size="xs"
              class="mt-2"
              :disabled="loggingIn"
              @click="requestLogin(activeTab, activeTab.error.login.profile ?? '')"
            >
              <Loader v-if="loggingIn" class="animate-spin" />
              <LogIn v-else />
              {{ loggingIn ? msg.common.loggingIn : msg.common.login }}
            </Button>
          </div>
        </div>
        <!-- タブごとに作り直して、前のタブの表のスクロール位置を残さない -->
        <ResultTable
          v-if="activeTab.result"
          :key="activeTab.id"
          v-model:changes="activeTab.changes"
          :result="activeTab.result"
          :exporting="exporting"
          :save-notice="activeSaveNotice"
          :edit="activeTab.edit"
          :edit-locked="running"
          @export="(format) => saveResult(activeTab, format)"
          @save="saveEdits"
        />
      </template>

      <ConfirmDialog
        :reason="confirmState.reason"
        :sql="confirmState.sql"
        @answer="onConfirmAnswer"
        @closed="focusEditorAfterDialog"
      />
      <TabMenu ref="tabMenu" :tabs="tabMenuTabs" :activity="activity" @close="closeTabs" />
      <HistoryDialog
        :open="historyOpen"
        :entries="history"
        :editor-has-sql="insertNeedsConfirm"
        :save-failed="historySaveFailed"
        :favorite-sqls="favoriteSqls"
        @insert="insertSql"
        @clear="saveHistory([])"
        @favorite="openFavoriteSave($event, false)"
        @close="historyOpen = false"
        @closed="focusEditorAfterDialog"
      />
      <FavoritesDialog
        :open="favoritesOpen"
        :favorites="favorites"
        :editor-has-sql="insertNeedsConfirm"
        :error="favoritesError"
        @insert="insertSql"
        @rename="onFavoriteRename"
        @remove="onFavoriteRemove"
        @close="favoritesOpen = false"
        @closed="focusEditorAfterDialog"
      />
      <FavoriteSaveDialog
        :sql="favoriteDraft"
        :error="favoriteSaveError"
        @save="onFavoriteSave"
        @close="favoriteDraft = null"
        @closed="onFavoriteSaveClosed"
      />
      <LogoutDialog
        :request="logoutRequest"
        :busy="loggingOut"
        @answer="onLogoutAnswer"
        @closed="focusEditorAfterDialog"
      />
      <LoginDialog
        :profile="loginRequest?.profile ?? null"
        :waiting="loggingIn"
        @start="startLogin"
        @close="closeLoginDialog"
        @closed="focusEditorAfterDialog"
        @abort="cancelAwsLogin"
      />
    </main>
    <ConnectionDialog :connection="editing" :is-new="editingIsNew" @save="saveConnection" @cancel="editing = null" />
  </div>
</template>

<style>
.layout {
  position: relative;
  display: grid;
  height: 100vh;
}
/* ツリーとメインパネルの境界線。グリッドの列にはせず、境目の上に重ねる */
.tree-splitter {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 4;
  width: 6px;
  cursor: col-resize;
}
.tree-splitter:hover,
.tree-splitter:focus-visible {
  background: color-mix(in oklch, var(--primary) 30%, transparent);
  outline: none;
}
.app {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 14px 14px;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
}
/* タブ。多いときはタブだけ横にスクロールし、＋とテーマの切り替えは常に見えるようにする */
.tabs {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  flex-shrink: 0;
  margin: 0 -14px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
}
.tab-list {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  /* 選んでいるタブの下線（::after）が 1px はみ出してスクロールバーが出るため、バーは表示しない */
  scrollbar-width: none;
}
.tab {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  max-width: 220px;
  height: 34px;
  border-radius: var(--radius) var(--radius) 0 0;
  color: var(--muted-foreground);
}
.tab:hover {
  background: var(--muted);
}
.tab.current {
  color: var(--foreground);
  background: var(--card);
  box-shadow:
    inset 1px 0 0 var(--border),
    inset -1px 0 0 var(--border),
    inset 0 2px 0 var(--primary);
}
/* 選んでいるタブは、下の線を消して本文とつなげる */
.tab.current::after {
  content: "";
  position: absolute;
  left: 1px;
  right: 1px;
  bottom: -1px;
  height: 1px;
  background: var(--card);
}
.tab-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 100%;
  padding: 0 4px 0 12px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.tab-title .name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tab .mark {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  color: var(--muted-foreground);
  font-size: 11px;
}
.tab .mark.tx {
  color: var(--warning);
  font-weight: 600;
}
/*
 * 上から並ぶ行（警告・実行先・ツールバー・エラー）は縮めない。高さが足りないときは、結果の表だけが縮んでスクロールする
 * （実行先の行は overflow: hidden なので、縮めると上が切れてしまう）
 */
.notice-banner,
.target,
.toolbar,
.error {
  flex-shrink: 0;
}
.target {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.target .label {
  padding: 1px 6px;
  border-radius: var(--radius-sm);
  background: var(--muted);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 600;
}
.target .database-select {
  height: 1.75rem;
  max-width: 320px;
}
.target .slash,
.target .none {
  color: var(--muted-foreground);
}
/* 狭い画面では、入りきらないボタンや表示を次の行に回す（ウィンドウの外にはみ出さないように） */
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.toolbar .sep {
  width: 1px;
  height: 20px;
  margin: 0 4px;
  background: var(--border);
}
.toolbar kbd {
  margin-left: 2px;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in oklch, var(--primary-foreground) 20%, transparent);
  font-family: inherit;
  font-size: 11px;
}
/*
 * 全文が入らなければ次の行に回り、1 行にも収まらないほど長い案内は省略する（全文は title で見せる）。
 * 折り返すかどうかは中身の幅で決まるので、min-width: 0 でも行には回る。
 */
.toolbar .tx,
.toolbar .status {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.toolbar .tx {
  color: var(--warning);
  font-weight: 600;
}
.toolbar .status {
  margin-left: auto;
  color: var(--muted-foreground);
}
.toolbar button {
  flex-shrink: 0;
}
/* 境界線。.app の gap のぶん上下を詰めて、つかみやすい高さにする */
.splitter {
  flex-shrink: 0;
  height: 8px;
  margin: -6px 0;
  cursor: row-resize;
  border-radius: 4px;
}
.splitter:hover,
.splitter:focus-visible {
  background: color-mix(in oklch, var(--primary) 30%, transparent);
  outline: none;
}
.error {
  display: flex;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in oklch, var(--destructive) 35%, transparent);
  border-radius: var(--radius);
  background: var(--destructive-muted);
  color: var(--destructive-foreground);
}
.error p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.error .hint {
  font-weight: 600;
  margin-bottom: 4px;
}
.error .message {
  color: var(--muted-foreground);
  font-size: 12px;
}
/* ツリーやダイアログの背景に隠れないよう、画面全体の上に枠を重ねる（クリックは下に通す） */
.layout.production::after {
  content: "";
  position: fixed;
  inset: 0;
  z-index: 5;
  border: 2px solid color-mix(in oklch, var(--destructive) 55%, transparent);
  pointer-events: none;
}
/*
 * エディタの上の案内。橙はトランザクション中の色なので使わない。
 * 未ログイン（実行できない）はエラーと同じ赤系、データベース未選択（実行はできる）は見落とさないよう黄色にする。
 */
.notice-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 13px;
  font-weight: 600;
}
.login-notice {
  border-color: color-mix(in oklch, var(--destructive) 35%, transparent);
  background: var(--destructive-muted);
  color: var(--destructive-foreground);
}
.database-notice {
  border-color: var(--caution);
  background: var(--caution-muted);
  color: var(--caution-foreground);
}
</style>
