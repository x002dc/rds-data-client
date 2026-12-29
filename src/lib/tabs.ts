import type { ActiveTarget } from "./connections";
import { msg } from "./i18n";

/**
 * クエリのタブ。タブごとに SQL と実行先を持つ（結果は画面の中だけで持ち、保存しない）。
 * アプリを閉じても残るよう、端末に保存する。
 */
export interface SavedTab {
  id: string;
  title: string;
  sql: string;
  /** このタブの SQL の実行先。null なら未選択。 */
  target: ActiveTarget | null;
}

export interface SavedTabs {
  tabs: SavedTab[];
  activeTabId: string;
}

export const TABS_KEY = "rds-data-client.tabs";

/** 「クエリ 1」「クエリ 2」… のうち、使われていない最小の番号の名前。 */
export function newTabTitle(tabs: SavedTab[]): string {
  const used = new Set(tabs.map((t) => t.title));
  let n = 1;
  while (used.has(msg.value.tabs.newTitle(n))) n++;
  return msg.value.tabs.newTitle(n);
}

function normalizeTarget(value: unknown, connectionIds: ReadonlySet<string>): ActiveTarget | null {
  if (!value || typeof value !== "object") return null;
  const { connectionId, database } = value as Record<string, unknown>;
  if (typeof connectionId !== "string" || !connectionIds.has(connectionId)) return null;
  return { connectionId, database: typeof database === "string" ? database : "" };
}

/**
 * 保存したタブを読み込む。壊れた値は捨て、削除済みの接続先を指す実行先は未選択にする。
 * タブの保存がなければ（以前の版から更新したときも）、`legacyTarget` を実行先にしたタブを 1 つ作る。
 */
export function loadTabs(
  storage: Pick<Storage, "getItem">,
  connectionIds: ReadonlySet<string>,
  legacyTarget: ActiveTarget | null,
  newId: () => string,
): SavedTabs {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(storage.getItem(TABS_KEY) ?? "null");
  } catch {
    // 壊れていれば作り直す
  }
  const raw = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const tabs: SavedTab[] = [];
  for (const item of Array.isArray(raw.tabs) ? raw.tabs : []) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    if (typeof t.id !== "string" || tabs.some((x) => x.id === t.id)) continue;
    tabs.push({
      id: t.id,
      title: typeof t.title === "string" && t.title ? t.title : newTabTitle(tabs),
      sql: typeof t.sql === "string" ? t.sql : "",
      target: normalizeTarget(t.target, connectionIds),
    });
  }
  if (tabs.length === 0) {
    const target = normalizeTarget(legacyTarget, connectionIds);
    tabs.push({ id: newId(), title: newTabTitle([]), sql: "SELECT 1;", target });
  }
  const activeTabId = tabs.some((t) => t.id === raw.activeTabId) ? (raw.activeTabId as string) : tabs[0].id;
  return { tabs, activeTabId };
}

/** 実行中のタブとトランザクションのタブ。どちらも 1 つだけ。 */
export interface TabActivity {
  runningTabId: string | null;
  transactionTabId: string | null;
}

/**
 * ほかのタブが実行中かトランザクション中で、このタブでは実行も BEGIN もできないなら、そのタブと理由。
 * トランザクション ID はアプリ全体で 1 つなので、ほかのタブで実行するとそのトランザクションに入ってしまう。
 */
export function busyElsewhere(
  tabId: string,
  activity: TabActivity,
): { tabId: string; reason: "transaction" | "running" } | null {
  const { runningTabId, transactionTabId } = activity;
  if (transactionTabId !== null && transactionTabId !== tabId) return { tabId: transactionTabId, reason: "transaction" };
  if (runningTabId !== null && runningTabId !== tabId) return { tabId: runningTabId, reason: "running" };
  return null;
}

/** 実行中やトランザクション中のタブは、実行先を切り替えたり閉じたりできない。 */
export function isTabBusy(tabId: string, activity: TabActivity): boolean {
  return activity.runningTabId === tabId || activity.transactionTabId === tabId;
}

/** タブの右クリックメニューの「閉じる」の種類。 */
export type CloseTabsAction = "this" | "others" | "right" | "all";

/**
 * `index` のタブで選んだ「閉じる」の対象になるタブの id（並びの順）。
 * 実行中・トランザクション中のタブは、どの操作でも閉じない。
 */
export function tabsToClose(
  tabs: readonly { id: string }[],
  index: number,
  action: CloseTabsAction,
  activity: TabActivity,
): string[] {
  const picked =
    action === "this"
      ? tabs.slice(index, index + 1)
      : action === "others"
        ? tabs.filter((_, i) => i !== index)
        : action === "right"
          ? tabs.slice(index + 1)
          : tabs;
  return picked.map((t) => t.id).filter((id) => !isTabBusy(id, activity));
}

/** `index` のタブを閉じたあとに選ぶタブの位置（同じ位置、なければ末尾）。タブが残らなければ -1。 */
export function indexAfterClose(index: number, remaining: number): number {
  return remaining === 0 ? -1 : Math.min(index, remaining - 1);
}
