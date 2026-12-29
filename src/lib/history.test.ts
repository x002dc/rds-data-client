import { describe, expect, it } from "vitest";
import type { CommandError } from "./api";
import {
  addHistory,
  filterHistory,
  HISTORY_KEY,
  HISTORY_LIMIT,
  HISTORY_SQL_LIMIT,
  HISTORY_TOTAL_SQL_LIMIT,
  failureOf,
  loadHistory,
  outcomeOf,
  outcomeText,
  type HistoryEntry,
} from "./history";

const entry = (id: string, sql = "SELECT 1", connectionName = "stg", database = "app"): Omit<HistoryEntry, "truncated"> => ({
  id,
  at: "2026-12-23T10:00:00.000Z",
  sql,
  target: { connectionName, database, production: false },
  outcome: { ok: true, rows: 1, updated: null, elapsedMs: 5 },
});

const storage = (value: string | null) => ({ getItem: (key: string) => (key === HISTORY_KEY ? value : null) });

describe("addHistory", () => {
  it("新しい履歴を先頭に足す", () => {
    const list = addHistory(addHistory([], entry("1")), entry("2"));
    expect(list.map((e) => e.id)).toEqual(["2", "1"]);
    expect(list[0].truncated).toBe(false);
  });

  it("件数の上限を超えたら、古いものから消す", () => {
    let list: HistoryEntry[] = [];
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) list = addHistory(list, entry(String(i)));
    expect(list).toHaveLength(HISTORY_LIMIT);
    expect(list[0].id).toBe(String(HISTORY_LIMIT + 4));
    expect(list[HISTORY_LIMIT - 1].id).toBe("5");
  });

  it("長すぎる SQL は先頭だけを残し、省略したことを記録する", () => {
    const [e] = addHistory([], entry("1", "x".repeat(HISTORY_SQL_LIMIT + 1)));
    expect(e.sql).toHaveLength(HISTORY_SQL_LIMIT);
    expect(e.truncated).toBe(true);
  });

  it("ちょうど上限の長さの SQL は省略しない", () => {
    const [e] = addHistory([], entry("1", "x".repeat(HISTORY_SQL_LIMIT)));
    expect(e.sql).toHaveLength(HISTORY_SQL_LIMIT);
    expect(e.truncated).toBe(false);
  });

  it("SQL の合計の長さが上限を超えたら、件数の上限の前でも古いものから消す", () => {
    const count = HISTORY_TOTAL_SQL_LIMIT / HISTORY_SQL_LIMIT;
    let list: HistoryEntry[] = [];
    for (let i = 0; i < count; i++) list = addHistory(list, entry(String(i), "x".repeat(HISTORY_SQL_LIMIT)));
    expect(list).toHaveLength(count);
    list = addHistory(list, entry("new", "x"));
    expect(list).toHaveLength(count);
    expect(list[0].id).toBe("new");
    expect(list[count - 1].id).toBe("1");
  });
});

describe("loadHistory", () => {
  it("保存した履歴を読み込む", () => {
    const saved = addHistory([], entry("1"));
    expect(loadHistory(storage(JSON.stringify(saved)))).toEqual(saved);
  });

  it("保存がない・壊れている・形が違うものは捨てる", () => {
    expect(loadHistory(storage(null))).toEqual([]);
    expect(loadHistory(storage("{"))).toEqual([]);
    expect(loadHistory(storage('{"a":1}'))).toEqual([]);
    const ok = addHistory([], entry("1"))[0];
    expect(loadHistory(storage(JSON.stringify([ok, { id: 1 }, null])))).toEqual([ok]);
  });

  it("件数の上限を超えて保存されていたら、上限まで読み込む", () => {
    const saved = Array.from({ length: HISTORY_LIMIT + 1 }, (_, i) => ({ ...entry(String(i)), truncated: false }));
    expect(loadHistory(storage(JSON.stringify(saved)))).toHaveLength(HISTORY_LIMIT);
  });

  it("件数の型が違うものは捨てる", () => {
    const ok = addHistory([], entry("1"))[0];
    const broken = { ...ok, outcome: { ok: true, elapsedMs: 5 } };
    expect(loadHistory(storage(JSON.stringify([broken])))).toEqual([]);
  });

  it("失敗した履歴も読み込む", () => {
    const failed = { ...addHistory([], entry("1"))[0], outcome: { ok: false, uncertain: false } };
    expect(loadHistory(storage(JSON.stringify([failed])))).toEqual([failed]);
  });

  it("以前の形の失敗は、エラーのメッセージを読み込まず、結果不明にする", () => {
    const base = addHistory([], entry("1"))[0];
    const old = { ...base, outcome: { ok: false, message: "Duplicate entry 'a@example.com'" } };
    expect(loadHistory(storage(JSON.stringify([old])))).toEqual([{ ...base, outcome: { ok: false, uncertain: true } }]);
  });
});

describe("filterHistory", () => {
  const list = [entry("1", "SELECT * FROM users", "stg", "app"), entry("2", "DELETE FROM orders", "prd", "shop")].map(
    (e) => ({ ...e, truncated: false }),
  );

  it("空白で区切った語がすべて含まれるものを、大文字と小文字を区別せずに探す", () => {
    expect(filterHistory(list, "from USERS").map((e) => e.id)).toEqual(["1"]);
    expect(filterHistory(list, "from").map((e) => e.id)).toEqual(["1", "2"]);
  });

  it("接続先の名前とデータベースでも探せる", () => {
    expect(filterHistory(list, "prd").map((e) => e.id)).toEqual(["2"]);
    expect(filterHistory(list, "shop delete").map((e) => e.id)).toEqual(["2"]);
  });

  it("空白だけなら絞り込まない", () => {
    expect(filterHistory(list, "  ")).toEqual(list);
  });
});

describe("outcomeText", () => {
  it("SELECT は行数、更新は更新件数、失敗は「失敗」、実行されたか分からないものは「結果不明」", () => {
    expect(outcomeText({ ok: true, rows: 12, updated: null, elapsedMs: 34 })).toBe("12 行（34 ms）");
    expect(outcomeText({ ok: true, rows: null, updated: 3, elapsedMs: 8 })).toBe("3 行更新（8 ms）");
    expect(outcomeText({ ok: false, uncertain: false })).toBe("失敗");
    expect(outcomeText({ ok: false, uncertain: true })).toBe("結果不明");
  });
});

describe("failureOf", () => {
  const err = (e: Partial<CommandError>): CommandError => ({ kind: "other", code: null, message: "", hint: null, ...e });

  it("DB が拒否したときや AWS に届いていないときは、失敗と言い切る", () => {
    expect(failureOf(err({ code: "BadRequestException", message: "syntax error" }))).toEqual({ ok: false, uncertain: false });
    expect(failureOf(err({ kind: "sso_expired" }))).toEqual({ ok: false, uncertain: false });
  });

  it("応答が届かなかったときは、結果不明にする", () => {
    expect(failureOf(err({ message: "dispatch failure: timeout" }))).toEqual({ ok: false, uncertain: true });
  });
});

describe("outcomeOf", () => {
  it("列があれば行数、なければ更新件数を残す", () => {
    expect(outcomeOf({ columns: ["a"], rows: [[1], [2]], numberOfRecordsUpdated: 0, elapsedMs: 3 })).toEqual({
      ok: true,
      rows: 2,
      updated: null,
      elapsedMs: 3,
    });
    expect(outcomeOf({ columns: [], rows: [], numberOfRecordsUpdated: 4, elapsedMs: 7 })).toEqual({
      ok: true,
      rows: null,
      updated: 4,
      elapsedMs: 7,
    });
  });
});
