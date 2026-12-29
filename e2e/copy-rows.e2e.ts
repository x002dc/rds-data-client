import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs, snap } from "./support/app";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const readClipboard = (page: import("@playwright/test").Page) => page.evaluate(() => navigator.clipboard.readText());

test("行番号で行を選び、Ctrl+C と右クリックメニューでタブ区切りにコピーする", async ({ page }) => {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "users", sql: "SELECT id, name, note FROM v_users" }]) },
    sql: [
      {
        match: "^SELECT id, name, note",
        result: {
          columns: ["id", "name", "note"],
          rows: [
            [1, "alice", null],
            [2, "bob", "a\tb"],
            [3, "carol", 'say "hi"'],
          ],
          numberOfRecordsUpdated: 0,
          elapsedMs: 3,
        },
      },
    ],
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  const rownum = (n: number) => page.locator("td.rownum", { hasText: new RegExp(`^\\s*${n}\\s*$`) });
  await expect(rownum(3)).toBeVisible();

  // 1 行目から Shift で 3 行目まで選び、Ctrl で 2 行目を外す
  await rownum(1).click();
  await rownum(3).click({ modifiers: ["Shift"] });
  await rownum(2).click({ modifiers: ["Control"] });
  await expect(page.getByText("2 行を選択中")).toBeVisible();
  await snap(page, "copy-rows-selected");
  await page.keyboard.press("Control+c");
  await expect(page.getByText("2 行をコピーしました")).toBeVisible();
  expect(await readClipboard(page)).toBe('1\talice\t\r\n3\tcarol\t"say ""hi"""');

  // 選んでいない行を右クリックすると、その行だけを選んでメニューを出す
  await page.getByRole("cell", { name: "bob" }).click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "コピー（1 行）" })).toBeFocused();
  await snap(page, "copy-rows-menu");
  await menu.getByRole("menuitem").click();
  await expect(menu).toBeHidden();
  expect(await readClipboard(page)).toBe('2\tbob\t"a\tb"');

  // 右上の ⚙ で「行のコピーで列名も付ける」をオンにすると 1 行目に列名を付ける。設定は端末に保存する
  await page.getByRole("button", { name: "設定", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "設定" });
  await settings.getByRole("tab", { name: "結果の表" }).click();
  await settings.getByLabel("行のコピーで列名も付ける").check();
  await snap(page, "copy-rows-settings");
  // タブで切り替える
  await settings.getByRole("tab", { name: "接続先のツリー" }).click();
  await expect(settings.getByLabel("システムのデータベースも表示する")).toBeVisible();
  await expect(settings.getByLabel("行のコピーで列名も付ける")).toBeHidden();
  await snap(page, "copy-rows-settings-tree");
  // Esc で閉じると ⚙ にフォーカスが戻る
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(page.getByRole("button", { name: "設定", exact: true })).toBeFocused();
  // Ctrl+C は表にフォーカスがあるときに効くので、行番号をクリックしてから押す
  await rownum(2).click();
  await page.keyboard.press("Control+c");
  await expect(page.getByText("1 行をコピーしました")).toBeVisible();
  expect(await readClipboard(page)).toBe('id\tname\tnote\r\n2\tbob\t"a\tb"');
  expect(await page.evaluate(() => localStorage.getItem("rds-data-client.copyWithHeader"))).toBe("true");
  await snap(page, "copy-rows-header");

  // セルをクリックすると、行の選択をやめる
  await page.getByRole("cell", { name: "alice" }).click();
  await expect(page.locator("tr.rowselected")).toHaveCount(0);
});
