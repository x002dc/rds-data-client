import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs } from "./support/app";

test("タブの SQL・実行先・今のタブは、開き直しても元に戻る（閉じたタブは戻らない）", async ({ page }) => {
  await openApp(page, {
    storage: {
      "rds-data-client.tabs": savedTabs([
        { title: "クエリ 1", sql: "SELECT 1;" },
        { title: "クエリ 2", sql: "SELECT 2;" },
      ]),
    },
  });
  const titles = page.locator(".tab-title");

  // 新しいタブは今のタブの実行先を引き継ぐ
  await page.getByRole("button", { name: "新しいタブ" }).click();
  await expect(titles).toHaveText(["クエリ 1", "クエリ 2", "クエリ 3"]);
  await editor(page).click();
  await page.keyboard.type("SELECT 3;");
  await page.getByRole("button", { name: "クエリ 1 を閉じる" }).click();
  await expect(titles).toHaveText(["クエリ 2", "クエリ 3"]);

  // 入力の直後に閉じても保存される（閉じる直前に保存する）
  await page.reload();
  await expect(titles).toHaveText(["クエリ 2", "クエリ 3"]);
  await expect(page.locator(".tab.current .tab-title")).toHaveText("クエリ 3");
  await expect(editor(page)).toHaveText("SELECT 3;");
  await expect(page.getByRole("combobox", { name: "実行先のデータベース" })).toHaveValue("app");
});
