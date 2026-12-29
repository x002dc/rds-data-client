import { describe, expect, it } from "vitest";
import { busyElsewhere, indexAfterClose, isTabBusy, loadTabs, newTabTitle, tabsToClose, TABS_KEY } from "./tabs";

const storage = (value: string | null) => ({ getItem: (key: string) => (key === TABS_KEY ? value : null) });
const ids = new Set(["a", "b"]);
let seq = 0;
const newId = () => `new-${++seq}`;

describe("newTabTitle", () => {
  it("使われていない最小の番号を付ける", () => {
    const tab = (title: string) => ({ id: title, title, sql: "", target: null });
    expect(newTabTitle([])).toBe("クエリ 1");
    expect(newTabTitle([tab("クエリ 1"), tab("users"), tab("クエリ 3")])).toBe("クエリ 2");
  });
});

describe("loadTabs", () => {
  it("保存がなければ、以前の実行先を使ったタブを 1 つ作る", () => {
    const loaded = loadTabs(storage(null), ids, { connectionId: "a", database: "app" }, newId);
    expect(loaded.tabs).toHaveLength(1);
    expect(loaded.tabs[0]).toMatchObject({ title: "クエリ 1", sql: "SELECT 1;", target: { connectionId: "a", database: "app" } });
    expect(loaded.activeTabId).toBe(loaded.tabs[0].id);
  });

  it("以前の実行先が削除済みの接続先なら、未選択にする", () => {
    const loaded = loadTabs(storage(null), ids, { connectionId: "gone", database: "" }, newId);
    expect(loaded.tabs[0].target).toBeNull();
  });

  it("保存したタブと選んでいたタブを戻す", () => {
    const saved = {
      tabs: [
        { id: "t1", title: "クエリ 1", sql: "SELECT 1;", target: { connectionId: "a", database: "" } },
        { id: "t2", title: "users", sql: "SELECT * FROM users;", target: { connectionId: "b", database: "app" } },
      ],
      activeTabId: "t2",
    };
    const loaded = loadTabs(storage(JSON.stringify(saved)), ids, null, newId);
    expect(loaded).toEqual(saved);
  });

  const load = (tabs: unknown[], activeTabId = "t1") =>
    loadTabs(storage(JSON.stringify({ tabs, activeTabId })), ids, null, newId);

  it("オブジェクトでない項目と id のない項目は捨てる", () => {
    expect(load([null, "x", { title: "id なし" }, { id: "t1" }]).tabs.map((t) => t.id)).toEqual(["t1"]);
  });

  it("同じ id のタブは最初のものだけ残す", () => {
    expect(load([{ id: "t1", title: "A" }, { id: "t1", title: "B" }]).tabs).toEqual([
      { id: "t1", title: "A", sql: "", target: null },
    ]);
  });

  it("型の違う名前と SQL は既定値にする", () => {
    expect(load([{ id: "t1", title: 1, sql: 2 }]).tabs[0]).toMatchObject({ title: "クエリ 1", sql: "" });
  });

  it("削除済みの接続先を指す実行先は未選択にし、データベースがなければ空にする", () => {
    const tabs = load([
      { id: "t1", target: { connectionId: "gone", database: "x" } },
      { id: "t2", target: { connectionId: "a" } },
    ]).tabs;
    expect(tabs.map((t) => t.target)).toEqual([null, { connectionId: "a", database: "" }]);
  });

  it("選んでいたタブがなければ、最初のタブを選ぶ", () => {
    expect(load([{ id: "t1" }, { id: "t2" }], "none").activeTabId).toBe("t1");
  });

  it("JSON が壊れていれば作り直す", () => {
    const loaded = loadTabs(storage("{"), ids, null, newId);
    expect(loaded.tabs).toHaveLength(1);
    expect(loaded.tabs[0].target).toBeNull();
  });
});

describe("タブの実行の制限", () => {
  const idle = { runningTabId: null, transactionTabId: null };

  it("何もしていなければ、どのタブでも実行できる", () => {
    expect(busyElsewhere("a", idle)).toBeNull();
    expect(isTabBusy("a", idle)).toBe(false);
  });

  it("トランザクション中は、そのタブでだけ実行できる", () => {
    const tx = { runningTabId: null, transactionTabId: "a" };
    expect(busyElsewhere("a", tx)).toBeNull();
    expect(busyElsewhere("b", tx)).toEqual({ tabId: "a", reason: "transaction" });
    expect(isTabBusy("a", tx)).toBe(true);
    expect(isTabBusy("b", tx)).toBe(false);
  });

  it("実行中は、ほかのタブでは実行できない（トランザクションの案内を優先する）", () => {
    expect(busyElsewhere("b", { runningTabId: "a", transactionTabId: null })).toEqual({ tabId: "a", reason: "running" });
    expect(busyElsewhere("b", { runningTabId: "a", transactionTabId: "a" })).toEqual({
      tabId: "a",
      reason: "transaction",
    });
    expect(isTabBusy("a", { runningTabId: "a", transactionTabId: null })).toBe(true);
  });
});

describe("indexAfterClose", () => {
  it("同じ位置のタブ、末尾を閉じたら 1 つ前、残らなければ -1", () => {
    expect(indexAfterClose(1, 3)).toBe(1);
    expect(indexAfterClose(3, 3)).toBe(2);
    expect(indexAfterClose(0, 0)).toBe(-1);
  });
});

describe("tabsToClose", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  const idle = { runningTabId: null, transactionTabId: null };

  it("このタブ・他のタブ・右側のタブ・すべてを選ぶ", () => {
    expect(tabsToClose(list, 1, "this", idle)).toEqual(["b"]);
    expect(tabsToClose(list, 1, "others", idle)).toEqual(["a", "c", "d"]);
    expect(tabsToClose(list, 1, "right", idle)).toEqual(["c", "d"]);
    expect(tabsToClose(list, 1, "all", idle)).toEqual(["a", "b", "c", "d"]);
  });

  it("いちばん右のタブでは、右側に閉じるタブはない", () => {
    expect(tabsToClose(list, 3, "right", idle)).toEqual([]);
  });

  it("実行中・トランザクション中のタブは閉じない", () => {
    const busy = { runningTabId: "c", transactionTabId: "a" };
    expect(tabsToClose(list, 1, "all", busy)).toEqual(["b", "d"]);
    expect(tabsToClose(list, 2, "this", busy)).toEqual([]);
  });
});
