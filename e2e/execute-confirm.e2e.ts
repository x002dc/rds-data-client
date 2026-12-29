import { expect, test } from "@playwright/test";
import { TEST_CONNECTION, editor, openApp, savedTabs, tauriCalls } from "./support/app";

/** エディタから実行した SQL の一覧（裏で取得する、補完やツリーの一覧の SQL は除く）。 */
const executed = async (page: import("@playwright/test").Page) =>
  (await tauriCalls(page))
    .filter((c) => c.cmd === "execute_sql")
    .map((c) => String(c.args.sql))
    .filter((sql) => !/information_schema|pg_catalog|^SHOW /i.test(sql));

test("WHERE のない DELETE は確認を出し、キャンセルしたら実行しない", async ({ page }) => {
  await openApp(page, { storage: { "rds-data-client.tabs": savedTabs([{ title: "del", sql: "DELETE FROM users" }]) } });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("WHERE 句のない DELETE は、テーブルのすべての行が対象になります。");
  await expect(dialog).toContainText("DELETE FROM users");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.locator(".status")).toHaveText("実行を取り消しました");
  expect(await executed(page)).toEqual([]);

  // ツールバーの「実行」から確認を出しても、閉じたらエディタにフォーカスを戻す（すぐに SQL を直せるように）
  await page.getByRole("button", { name: /^実行/ }).click();
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  await expect(editor(page)).toBeFocused();

  // 確かめてから実行すれば、実行する
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await page.getByRole("dialog").getByRole("button", { name: "実行する" }).click();
  await expect.poll(() => executed(page)).toEqual(["DELETE FROM users"]);
});

test("本番環境の接続先では、変更する文の前に確認を出す。SELECT は確認しない", async ({ page }) => {
  await openApp(page, {
    storage: {
      "rds-data-client.connections": [{ ...TEST_CONNECTION, production: true }],
      "rds-data-client.tabs": savedTabs([
        { title: "ins", sql: "INSERT INTO users (id) VALUES (1)" },
        { title: "sel", sql: "SELECT * FROM users" },
      ]),
    },
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("本番環境として設定した接続先で");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  expect(await executed(page)).toEqual([]);

  await page.locator(".tab-title", { hasText: "sel" }).click();
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => executed(page)).toEqual(["SELECT * FROM users"]);
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("COMMIT の結果が分からなければ、SQL の実行を止めて COMMIT のやり直しを促す", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "tx", sql: "SELECT 1" }]) },
    // AWS の応答がない通信エラー（コードなし）は、コミット済みのことがある
    commitError: { kind: "other", code: null, message: "dispatch failure: io error", hint: null },
  });
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByText("トランザクション中", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "COMMIT", exact: true }).click();
  await expect(page.getByText("COMMIT の結果が不明です")).toBeVisible();
  await expect(page.getByText(/コミットされたかどうか分かりません。もう一度 COMMIT を押してください/)).toBeVisible();

  // トランザクションの中で SELECT すると、コミットできたと誤解しやすいので実行しない
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".status")).toHaveText("COMMIT の結果が分かりません。先に COMMIT をもう一度押してください");
  expect(await executed(page)).toEqual([]);

  // やり直した COMMIT が通れば、トランザクションは終わる
  await page.getByRole("button", { name: "COMMIT", exact: true }).click();
  await expect(page.getByRole("button", { name: "BEGIN" })).toBeVisible();
  const commits = (await tauriCalls(page)).filter((c) => c.cmd === "commit_transaction");
  expect(commits).toHaveLength(2);
});

test("DDL だけは、時間切れの後も DB 側で続けさせる", async ({ page }) => {
  await openApp(page, {
    storage: {
      "rds-data-client.tabs": savedTabs([
        { title: "ddl", sql: "ALTER TABLE users ADD c int" },
        { title: "ins", sql: "INSERT INTO users (id) VALUES (1)" },
      ]),
    },
    sql: [
      {
        match: "^ALTER",
        error: { kind: "statement_timeout", code: "StatementTimeoutException", message: "timeout", hint: "もう一度実行せず" },
      },
    ],
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("もう一度実行せず")).toBeVisible();

  await page.locator(".tab-title", { hasText: "ins" }).click();
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => executed(page)).toHaveLength(2);
  const flags = (await tauriCalls(page))
    .filter((c) => c.cmd === "execute_sql" && /^(ALTER|INSERT)/.test(String(c.args.sql)))
    .map((c) => c.args.continueAfterTimeout);
  expect(flags).toEqual([true, false]);
});
