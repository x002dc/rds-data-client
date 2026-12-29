import { computed, onBeforeUnmount, onMounted, ref, watch, type Raw } from "vue";
import type { EditorView } from "@codemirror/view";
import type { CommandError, ConnectionConfig, QueryResult } from "@/lib/api";
import type { RoutineEntry, TableEntry } from "@/lib/catalog";
import { ACTIVE_KEY, type ActiveTarget } from "@/lib/connections";
import type { SaveNotice } from "@/lib/exportResult";
import { emptyChanges, type EditState, type GridChanges } from "@/lib/gridEdit";
import { msg } from "@/lib/i18n";
import type { RoutineDefinition } from "@/lib/routineDefinition";
import type { TableDefinition } from "@/lib/tableDefinition";
import { indexAfterClose, loadTabs, newTabTitle, TABS_KEY, type SavedTab } from "@/lib/tabs";
import type { Load } from "@/lib/tree";

/**
 * クエリのタブ。SQL と実行先は保存し、結果・エラー・状態の表示は画面の中だけで持つ。
 * 結果とエディタは大きいので、深く reactive にしない（markRaw）。
 */
export interface Tab extends SavedTab {
  result: Raw<QueryResult> | null;
  error: CommandError | null;
  status: string;
  view: Raw<EditorView> | null;
  /**
   * 定義のタブなら、その対象（テーブル、または関数・プロシージャ）と取得の状態（定義のタブはエディタを持たない。保存もしない）。
   * クエリのタブなら null。
   */
  definition: TabDefinition | null;
  /**
   * 結果を保存した結果（保存したパスか、失敗のエラー）。どの結果を保存したかを `result` に持ち、
   * 実行し直して結果が変わったら出さない。実行のエラーやステータスとは別に、結果の表の上に出す。
   */
  saveNotice: ({ result: Raw<QueryResult> } & SaveNotice) | null;
  /** 結果を出した SQL と接続設定。編集を保存したあとに、同じ SQL で結果を取り直すのに使う。 */
  source: { sql: string; config: ConnectionConfig } | null;
  /** 結果を編集できるかどうか。更新系の文の結果や、結果がなければ null。 */
  edit: EditState | null;
  /** 結果に対する、保存していない編集。 */
  changes: GridChanges;
}

type TabDefinition =
  | { kind: "table"; table: TableEntry; load: Load<TableDefinition> }
  | { kind: "routine"; routine: RoutineEntry; load: Load<RoutineDefinition> };

const toTab = (t: SavedTab, definition: TabDefinition | null): Tab => ({
  ...t,
  result: null,
  error: null,
  status: "",
  view: null,
  definition,
  saveNotice: null,
  source: null,
  edit: null,
  changes: emptyChanges(),
});

/**
 * タブの並びと、今のタブ。クエリのタブの SQL と実行先は端末に保存し、次に開いたときに戻す。
 * `connectionIds` は保存した接続先の ID（削除済みの接続先を指す実行先は未選択にする）。
 * `legacyTarget` は以前の版で 1 つだけ保存していた実行先で、タブの保存がなければ最初のタブの実行先として引き継ぐ。
 */
export function useTabs(connectionIds: ReadonlySet<string>, legacyTarget: ActiveTarget | null) {
  const saved = loadTabs(localStorage, connectionIds, legacyTarget, () => crypto.randomUUID());
  const tabs = ref<Tab[]>(saved.tabs.map((t) => toTab(t, null)));
  const activeTabId = ref(saved.activeTabId);
  const activeTab = computed(() => tabs.value.find((t) => t.id === activeTabId.value) ?? tabs.value[0]);
  /** クエリのタブ（定義のタブを除く）。保存するのも、エディタを持つのもこちらだけ。 */
  const queryTabs = computed(() => tabs.value.filter((t) => !t.definition));

  /** タブを保存する。入力のたびに全タブを書き込まないよう、少し待ってまとめて保存する。 */
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  function saveTabs() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const value = {
      tabs: queryTabs.value.map(({ id, title, sql, target }) => ({ id, title, sql, target })),
      activeTabId: activeTabId.value,
    };
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(value));
    } catch {
      // 端末の保存領域（数 MB）を超えたとき。前回保存した内容のまま残る
      activeTab.value.status = msg.value.app.tabsSaveFailed;
    }
  }
  watch(
    () => [queryTabs.value.map(({ id, title, sql, target }) => [id, title, sql, target?.connectionId, target?.database]), activeTabId.value],
    () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveTabs, 300);
    },
  );
  // 以前の版から引き継いだ実行先は、すぐにタブの形式で保存してから消す
  saveTabs();
  localStorage.removeItem(ACTIVE_KEY);
  // 閉じる直前の入力も保存する
  const flushTabs = () => {
    if (saveTimer !== undefined) saveTabs();
  };
  onMounted(() => {
    window.addEventListener("beforeunload", flushTabs);
    document.addEventListener("visibilitychange", flushTabs);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("beforeunload", flushTabs);
    document.removeEventListener("visibilitychange", flushTabs);
  });

  /** 新しいタブを開いて選ぶ。開いたタブ（reactive なもの）を返す。 */
  function openTab(title: string, sql: string, target: ActiveTarget | null, definition: TabDefinition | null = null): Tab {
    tabs.value.push(toTab({ id: crypto.randomUUID(), title, sql, target }, definition));
    const tab = tabs.value[tabs.value.length - 1];
    activeTabId.value = tab.id;
    return tab;
  }

  /**
   * `ids` のタブを閉じる（実行中・トランザクション中かは呼び出し側で確かめる）。
   * 今のタブを閉じたら、`keepId` のタブが残っていればそれを、なければ同じ位置のタブを選ぶ。
   * タブが残らなければ、今のタブの実行先で空のタブを開く。
   */
  function closeTabs(ids: string[], keepId: string) {
    if (ids.length === 0) return;
    const closing = new Set(ids);
    const current = activeTab.value;
    const index = tabs.value.indexOf(current);
    tabs.value = tabs.value.filter((t) => !closing.has(t.id));
    const next = indexAfterClose(index, tabs.value.length);
    if (next < 0) {
      openTab(newTabTitle([]), "", current.target);
    } else if (closing.has(current.id)) {
      activeTabId.value = tabs.value.some((t) => t.id === keepId) ? keepId : tabs.value[next].id;
    } else {
      // 閉じたボタンやメニューが消えてフォーカスが行き場を失わないよう、今のタブのエディタに戻す
      activeTab.value.view?.focus();
    }
  }

  return { tabs, activeTabId, activeTab, queryTabs, openTab, closeTabs };
}
