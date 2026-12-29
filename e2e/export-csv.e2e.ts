import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs, tauriCalls } from "./support/app";

/** 保存のコマンドに渡した CSV の中身（呼んだ順）。 */
async function savedCsv(page: import("@playwright/test").Page): Promise<string[]> {
  return (await tauriCalls(page)).filter((c) => c.cmd === "export_result").map((c) => String(c.args.contents));
}

test("CSV の保存では、既定で数式として動く値の先頭に ' を付け、設定でオフにできる", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "orders", sql: "SELECT note, amount FROM orders" }]) },
    sql: [
      {
        match: "^SELECT note, amount",
        result: {
          // DECIMAL は文字列で届く
          columns: ["note", "amount"],
          rows: [["=HYPERLINK(\"http://example.com\")", "-1.50"]],
          numberOfRecordsUpdated: 0,
          elapsedMs: 3,
        },
      },
    ],
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("-1.50")).toBeVisible();

  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await expect.poll(() => savedCsv(page)).toHaveLength(1);
  expect((await savedCsv(page))[0]).toBe('\uFEFFnote,amount\r\n"\'=HYPERLINK(""http://example.com"")",-1.50\r\n');

  // 右上の ⚙ でオフにすると、そのまま出す。設定は端末に保存する
  await page.getByRole("button", { name: "設定", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "設定" });
  await settings.getByRole("tab", { name: "結果の表" }).click();
  await expect(settings.getByLabel("CSV の値が数式として動かないようにする")).toBeChecked();
  await settings.getByLabel("CSV の値が数式として動かないようにする").uncheck();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("rds-data-client.csvFormulaGuard"))).toBe("false");

  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await expect.poll(() => savedCsv(page)).toHaveLength(2);
  expect((await savedCsv(page))[1]).toBe('\uFEFFnote,amount\r\n"=HYPERLINK(""http://example.com"")",-1.50\r\n');
});
