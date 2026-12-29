import { expect, test, type Locator } from "@playwright/test";
import { editor, openApp, savedTabs, snap, tauriCalls } from "./support/app";

test("実行した SQL が履歴に残り、選ぶと確かめてからエディタを置き換える", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT name FROM users" }]) },
    sql: [{ match: "^SELECT name FROM users", result: { columns: ["name"], rows: [["alice"], ["bob"]], numberOfRecordsUpdated: 0, elapsedMs: 12 } }],
  });

  const sqlEditor = editor(page);
  await sqlEditor.click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("cell", { name: "alice" })).toBeVisible();
  const executed = (await tauriCalls(page)).filter((c) => c.cmd === "execute_sql").map((c) => c.args.sql);
  expect(executed).toContain("SELECT name FROM users");

  // エディタを書き換えてから、履歴の SQL を選ぶ
  await page.keyboard.press("Control+A");
  await page.keyboard.type("SELECT 2");
  await page.getByRole("button", { name: "履歴" }).click();
  const dialog = page.getByRole("dialog", { name: "SQL の実行履歴" });
  await expect(dialog).toContainText("2 行（12 ms）");
  await snap(page, "history-dialog");

  await dialog.getByRole("button", { name: /SELECT name FROM users/ }).click();
  await expect(dialog).toContainText("置き換えますか？");
  await dialog.getByRole("button", { name: "置き換える" }).click();
  await expect(dialog).toBeHidden();
  await expect(sqlEditor).toHaveText("SELECT name FROM users");
});

test("狭い画面でも、確認文はボタンの上の行に出て、ボタンに重ならない", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 700 });
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT 1" }]) },
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  // 狭い画面では結果の概要（「1 行（3 ms）」）がツールバーに収まらないので、結果の表で待つ
  await expect(page.getByRole("columnheader", { name: "result" })).toBeVisible();

  await page.getByRole("button", { name: "履歴" }).click();
  const dialog = page.getByRole("dialog", { name: "SQL の実行履歴" });

  // 置き換えの確認（エディタに SQL があるので確かめる）
  await dialog.locator(".item").first().click();
  await expectAbove(dialog.getByText("置き換えますか？"), dialog.getByRole("button", { name: "やめる" }));
  await snap(page, "history-replace-narrow");
  await dialog.getByRole("button", { name: "やめる" }).click();

  // すべて消すの確認
  await dialog.getByRole("button", { name: "履歴をすべて消す" }).click();
  await expectAbove(dialog.getByText("履歴をすべて消しますか？"), dialog.getByRole("button", { name: "やめる" }));
  await snap(page, "history-clear-narrow");
});

/** `text` が `button` より上の行にあり、重ならない。 */
async function expectAbove(text: Locator, button: Locator) {
  const t = await text.boundingBox();
  const b = await button.boundingBox();
  expect(t!.y + t!.height).toBeLessThanOrEqual(b!.y);
}
