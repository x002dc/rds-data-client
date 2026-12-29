import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs } from "./support/app";

const COLUMNS = Array.from({ length: 20 }, (_, i) => `long_column_name_${i + 1}`);

for (const rowCount of [1, 100]) {
  test(`結果の枠は、${rowCount} 行でも画面の下まで広がる`, async ({ page }) => {
    await openApp(page, {
      storage: { "rds-data-client.tabs": savedTabs([{ title: "クエリ 1", sql: "EXPLAIN SELECT 1" }]) },
      sql: [
        {
          match: "EXPLAIN",
          result: {
            columns: COLUMNS,
            rows: Array.from({ length: rowCount }, () => COLUMNS.map(() => "value")),
            numberOfRecordsUpdated: 0,
            elapsedMs: 1,
          },
        },
      ],
    });
    await editor(page).click();
    await page.keyboard.press("Control+Enter");
    await expect(page.locator(".result tbody tr")).toHaveCount(rowCount);

    // 下に残るのは、メインパネルの余白（14px）だけ
    const bottom = await page.locator(".result").evaluate((el) => el.getBoundingClientRect().bottom);
    expect(bottom).toBeCloseTo(800 - 14, 0);
  });
}
