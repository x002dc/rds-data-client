import { expect, test } from "@playwright/test";
import { openApp, savedTabs, snap } from "./support/app";

const tabs = savedTabs([
  { title: "クエリ 1", sql: "SELECT 1;" },
  { title: "クエリ 2", sql: "SELECT 2;" },
  { title: "クエリ 3", sql: "" },
]);

test.beforeEach(async ({ page }) => {
  await openApp(page, { storage: { "rds-data-client.tabs": tabs } });
});

test("他のタブを閉じる: SQL のあるタブを閉じるときは確かめてから閉じる", async ({ page }) => {
  const titles = page.locator(".tab-title");
  await expect(titles).toHaveCount(3);

  await titles.nth(2).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await snap(page, "tab-menu-open");

  await menu.getByRole("menuitem", { name: "他のタブを閉じる" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 個のタブを閉じますか？");
  await snap(page, "tab-menu-confirm");

  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(titles).toHaveCount(1);
  await expect(titles.first()).toContainText("クエリ 3");
});

test("右端のタブで開いても、メニューは画面からはみ出さない", async ({ page }) => {
  // タブをたくさん並べて、画面の右端の近くにタブがある状態にする
  const many = savedTabs(Array.from({ length: 14 }, (_, i) => ({ title: `クエリ ${i + 1}`, sql: "" })));
  await page.evaluate((value) => localStorage.setItem("rds-data-client.tabs", JSON.stringify(value)), many);
  await page.reload();
  await page.locator(".cm-content").first().waitFor();

  const viewport = page.viewportSize()!;
  // 見えているタブの名前のうち、いちばん右にあるものの右端で右クリックする
  const { x, y } = await page.evaluate(() => {
    const list = document.querySelector(".tab-list")!.getBoundingClientRect();
    const rights = [...document.querySelectorAll(".tab-title")]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.right <= list.right);
    const last = rights[rights.length - 1];
    return { x: last.right - 4, y: last.top + last.height / 2 };
  });
  await page.mouse.click(x, y, { button: "right" });

  const box = await page.getByRole("menu").boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  await snap(page, "tab-menu-edge");
});

test("Esc でメニューを閉じると、右クリックしたタブにフォーカスが戻る", async ({ page }) => {
  const tab = page.locator(".tab-title").nth(1);
  await tab.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(tab).toBeFocused();
});
