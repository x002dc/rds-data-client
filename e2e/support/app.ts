import type { Page } from "@playwright/test";
import type { CommandError, QueryResult, ResourceLists } from "../../src/lib/api";

/**
 * E2E でアプリを開くための準備。
 * - Rust 側のコマンド（invoke）を偽の応答に差し替える。本物の AWS や DB にはつながらない
 * - localStorage に接続先やタブを入れておき、その状態から始める
 *
 * 差し替えは @tauri-apps/api/mocks の mockIPC と同じく `window.__TAURI_INTERNALS__.invoke` を置き換える。
 * ページの読み込み前に入れる必要があるため、addInitScript で入れる（アプリのコードには手を入れない）。
 */

/** SQL がこの正規表現に一致したら `result` を返す（上から順に見る）。`error` を指定するとその値で失敗させる。 */
export interface SqlRule {
  match: string;
  /** 型はアプリと同じもの（Rust 側の返す形が変わったら、偽の応答も型エラーで気づけるように）。 */
  result?: QueryResult;
  error?: CommandError;
}

export interface AppState {
  /** localStorage に入れておく値（キーと JSON にする値）。 */
  storage?: Record<string, unknown>;
  /** execute_sql の応答。どれにも一致しなければ、1 行 1 列の結果を返す。 */
  sql?: SqlRule[];
  /** 指定すると、最初の commit_transaction をこのエラーで失敗させる（2 回目からは成功する。やり直しを試せるように）。 */
  commitError?: SqlRule["error"];
  /** 接続設定で取得する、クラスターとシークレットの一覧。省略すると、どちらも空。 */
  resources?: ResourceLists;
}

/** テスト用の接続先（MySQL、本番ではない）。 */
export const TEST_CONNECTION = {
  id: "conn-1",
  name: "テスト用",
  profile: "",
  region: "ap-northeast-1",
  resourceArn: "arn:aws:rds:ap-northeast-1:000000000000:cluster:test",
  secretArn: "arn:aws:secretsmanager:ap-northeast-1:000000000000:secret:test",
  engine: "mysql",
  production: false,
};

/** タブを並べた保存状態（src/lib/tabs.ts の SavedTabs と同じ形）。実行先はテスト用の接続先の `app`。 */
export function savedTabs(tabs: { title: string; sql: string }[], activeIndex = 0) {
  const list = tabs.map((t, i) => ({
    id: `tab-${i + 1}`,
    title: t.title,
    sql: t.sql,
    target: { connectionId: TEST_CONNECTION.id, database: "app" },
  }));
  return { tabs: list, activeTabId: list[activeIndex].id };
}

/** Rust 側を差し替え、localStorage を入れた状態でアプリを開く。 */
export async function openApp(page: Page, state: AppState = {}) {
  const args: Parameters<typeof installFakeTauri>[0] = {
    storage: {
      "rds-data-client.connections": [TEST_CONNECTION],
      ...state.storage,
    },
    sql: state.sql ?? [],
    commitError: state.commitError ?? null,
    resources: state.resources ?? {
      clusters: { status: "ok", value: { items: [], truncated: false } },
      secrets: { status: "ok", value: { items: [], truncated: false } },
    },
  };
  // 結果のセルの型（CellValue）は再帰する型で、Playwright の引数の型の検査が終わらなくなるため、ここだけ型を緩める
  await page.addInitScript(installFakeTauri as (arg: unknown) => void, args as unknown);
  await page.goto("/");
  await page.locator(".cm-content").first().waitFor();
}

/** 今のタブの SQL エディタ（タブごとにエディタがあり、ほかのタブのものは隠れている）。 */
export function editor(page: Page) {
  return page.locator(".cm-content:visible");
}

/**
 * 画面のスクリーンショットを test-results/screens/<name>.png に保存する（見た目を目で確かめるため）。
 * test-results は実行のたびに消えるので、残したいものは別の場所に写す。
 */
export async function snap(page: Page, name: string) {
  await page.screenshot({ path: `test-results/screens/${name}.png` });
}

/** 呼ばれたコマンドの記録（コマンド名と引数）。 */
export async function tauriCalls(page: Page): Promise<{ cmd: string; args: Record<string, unknown> }[]> {
  return page.evaluate(() => (window as unknown as { __e2eCalls: never[] }).__e2eCalls);
}

/** ページの中で動く。外の変数は使えない（引数だけを使う）。 */
function installFakeTauri({
  storage,
  sql,
  commitError,
  resources,
}: {
  storage: Record<string, unknown>;
  sql: SqlRule[];
  commitError: SqlRule["error"] | null;
  resources: ResourceLists;
}) {
  // 再読み込みのたびに入れ直さない（アプリが保存した値を消さないように）
  if (!sessionStorage.getItem("e2e-initialized")) {
    sessionStorage.setItem("e2e-initialized", "1");
    localStorage.clear();
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, JSON.stringify(value));
  }

  const calls: { cmd: string; args: Record<string, unknown> }[] = [];
  (window as unknown as { __e2eCalls: typeof calls }).__e2eCalls = calls;

  let commitFailed = false;
  const defaultResult = { columns: ["result"], rows: [[1]], numberOfRecordsUpdated: 0, elapsedMs: 3 };
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    execute_sql: (args) => {
      const text = String(args.sql ?? "");
      const rule = sql.find((r) => new RegExp(r.match, "i").test(text));
      if (rule?.error) throw rule.error;
      return rule?.result ?? defaultResult;
    },
    begin_transaction: () => "tx-1",
    commit_transaction: () => {
      if (commitError && !commitFailed) {
        commitFailed = true;
        throw commitError;
      }
      return "COMMIT";
    },
    rollback_transaction: () => "ROLLBACK",
    login_status: () => "not_applicable",
    profile_login_method: () => null,
    list_profiles: () => [],
    list_resources: () => resources,
    export_result: () => null,
    set_language: () => null,
  };

  const callbacks = new Map<number, (data: unknown) => void>();
  let nextId = 1;
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      calls.push({ cmd, args });
      const handler = handlers[cmd];
      if (!handler) throw { kind: "other", code: null, message: `E2E: 差し替えていないコマンド ${cmd}`, hint: null };
      return handler(args);
    },
    transformCallback: (callback: (data: unknown) => void) => {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    runCallback: (id: number, data: unknown) => callbacks.get(id)?.(data),
    callbacks,
  };
}
