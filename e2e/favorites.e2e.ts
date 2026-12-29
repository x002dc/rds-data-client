import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs, snap } from "./support/app";

const FAVORITES_KEY = "rds-data-client.favorites";

test("ツールバーの ☆ で登録し、一覧から選んでエディタに入れる", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT count(*)\nFROM users" }]) },
  });

  await page.getByRole("button", { name: "お気に入りに追加" }).click();
  const save = page.getByRole("dialog", { name: "お気に入りに登録" });
  await expect(save.getByLabel("名前")).toHaveValue("SELECT count(*)");
  await snap(page, "favorites-save");
  await save.getByLabel("名前").fill("ユーザー数");
  await save.getByRole("button", { name: "登録" }).click();
  await expect(save).toBeHidden();
  // ツールバーから開いたときは、閉じたらエディタにフォーカスが戻る
  await expect(editor(page)).toBeFocused();

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), FAVORITES_KEY);
  expect(saved).toMatchObject([{ name: "ユーザー数", sql: "SELECT count(*)\nFROM users" }]);

  // 新しいタブ（空）に入れる。空なので確かめずに入る
  await page.getByRole("button", { name: "新しいタブ" }).click();
  await page.getByRole("button", { name: "お気に入り", exact: true }).click();
  const list = page.getByRole("dialog", { name: "SQL のお気に入り" });
  await snap(page, "favorites-list");
  await list.locator(".item", { hasText: "ユーザー数" }).click();
  await expect(list).toBeHidden();
  await expect(editor(page)).toHaveText("SELECT count(*)FROM users");
});

test("履歴の ☆ から登録すると、登録のダイアログが履歴の上に開き、閉じると ☆ にフォーカスが戻る", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT 1" }]) },
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("1 行（3 ms）").first()).toBeVisible();

  await page.getByRole("button", { name: "履歴" }).click();
  const history = page.getByRole("dialog", { name: "SQL の実行履歴" });
  const star = history.getByRole("button", { name: "お気に入りに登録する" });
  await star.hover();
  await snap(page, "history-row-hover-star");
  await history.locator(".item").first().hover();
  await snap(page, "history-row-hover-item");

  await star.click();
  const save = page.getByRole("dialog", { name: "お気に入りに登録" });
  await expect(save).toBeVisible();
  await snap(page, "history-favorite-save");

  // Esc では登録のダイアログだけが閉じ、履歴は開いたまま
  await page.keyboard.press("Escape");
  await expect(save).toBeHidden();
  await expect(history).toBeVisible();
  await expect(star).toBeFocused();

  await star.click();
  await save.getByRole("button", { name: "登録" }).click();
  await expect(save).toBeHidden();
  await expect(history.getByRole("button", { name: /お気に入りに登録済み/ })).toBeVisible();
  await snap(page, "history-starred");
});

test("名前の変更と削除。狭い画面でも削除の確認文が切れず、ボタンに重ならない", async ({ page }) => {
  const longName = "とても長い名前のお気に入り".repeat(6);
  await page.setViewportSize({ width: 560, height: 700 });
  await openApp(page, {
    storage: { [FAVORITES_KEY]: [{ id: "f1", name: longName, sql: "SELECT 1" }, { id: "f2", name: "注文", sql: "SELECT * FROM orders" }] },
  });
  await page.getByRole("button", { name: "お気に入り", exact: true }).click();
  const list = page.getByRole("dialog", { name: "SQL のお気に入り" });

  // 名前の変更（Esc は入力だけを取り消し、ダイアログは閉じない）
  await list.getByRole("button", { name: "注文 の名前を変える" }).click();
  const input = list.getByLabel("お気に入りの名前");
  await input.fill("取り消す名前");
  await page.keyboard.press("Escape");
  await expect(list).toBeVisible();
  await expect(list).toContainText("注文");
  await list.getByRole("button", { name: "注文 の名前を変える" }).click();
  await input.fill("注文の一覧");
  await page.keyboard.press("Enter");
  await expect(list.locator(".item", { hasText: "注文の一覧" })).toBeVisible();

  // 長い名前の削除の確認
  await list.getByRole("button", { name: `${longName} を消す` }).click();
  const message = list.getByText("をお気に入りから消しますか？元に戻せません");
  await expect(message).toBeVisible();
  await snap(page, "favorites-remove-narrow");
  const text = await message.boundingBox();
  const cancel = await list.getByRole("button", { name: "やめる" }).boundingBox();
  // 確認文とボタンが重ならない（横に並ぶか、確認文が上の行にある）
  const apart = text!.x + text!.width <= cancel!.x || text!.y + text!.height <= cancel!.y;
  expect(apart).toBe(true);

  await list.getByRole("button", { name: "消す", exact: true }).click();
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), FAVORITES_KEY);
  expect(saved).toEqual([{ id: "f2", name: "注文の一覧", sql: "SELECT * FROM orders" }]);
});
