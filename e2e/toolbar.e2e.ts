import { expect, test, type Locator, type Page } from "@playwright/test";
import { editor, openApp, savedTabs, snap } from "./support/app";

/** 要素がウィンドウの中に収まっている。 */
async function expectInside(page: Page, locator: Locator) {
  const viewport = page.viewportSize()!;
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
}

test("狭い画面では、ツールバーのボタンと結果の概要が次の行に回り、はみ出さない", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 700 });
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT 1" }]) },
  });
  const toolbar = page.locator(".toolbar");

  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(toolbar.getByText("1 行（3 ms）")).toBeVisible();
  await expectInside(page, toolbar.getByRole("button", { name: "BEGIN" }));
  await expectInside(page, toolbar.getByText("1 行（3 ms）"));
  await snap(page, "toolbar-narrow");

  // トランザクション中は COMMIT・ROLLBACK と状態の表示が並ぶ
  await toolbar.getByRole("button", { name: "BEGIN" }).click();
  await expect(toolbar.getByText("トランザクション中")).toBeVisible();
  for (const name of ["COMMIT", "ROLLBACK"]) await expectInside(page, toolbar.getByRole("button", { name }));
  await expectInside(page, toolbar.getByText("トランザクション中"));
  await snap(page, "toolbar-narrow-transaction");
});

test("広い画面では、ツールバーは 1 行のまま", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "SELECT 1" }]) },
  });
  const toolbar = page.locator(".toolbar");
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(toolbar.getByText("1 行（3 ms）")).toBeVisible();
  const run = await toolbar.getByRole("button", { name: /実行/ }).boundingBox();
  const status = await toolbar.getByText("1 行（3 ms）").boundingBox();
  // 同じ行にある（縦の位置が重なる）
  expect(status!.y).toBeLessThan(run!.y + run!.height);
  await snap(page, "toolbar-wide");
});
