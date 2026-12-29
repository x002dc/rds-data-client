import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs, snap, tauriCalls, TEST_CONNECTION } from "./support/app";

/** 接続先「テスト用」のノード（ツリーの 1 行目）。 */
const connectionNode = (page: import("@playwright/test").Page) =>
  page.locator(".tree .node").filter({ hasText: "テスト用" }).first();

test("接続先の ⋯ メニュー: ボタンの下に開き、Esc で閉じるとノードにフォーカスが戻る", async ({ page }) => {
  await openApp(page);
  const button = page.getByRole("button", { name: "テスト用 のメニュー", exact: true });
  await button.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "新しいタブで開く" })).toBeFocused();
  // ⋯ ボタンの下に出す
  const [buttonBox, menuBox] = [await button.boundingBox(), await menu.boundingBox()];
  expect(Math.round(menuBox!.y)).toBe(Math.round(buttonBox!.y + buttonBox!.height));
  await snap(page, "tree-menu-open");

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(connectionNode(page)).toBeFocused();
});

test("接続先の削除: 確認でキャンセルすると削除せず、削除すると一覧から消える", async ({ page }) => {
  await openApp(page);
  await connectionNode(page).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "削除" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("接続先を削除しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  await expect(connectionNode(page)).toBeVisible();
  // ダイアログを閉じると、メニューを開いたノードにフォーカスが戻る
  await expect(connectionNode(page)).toBeFocused();

  await connectionNode(page).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "削除" }).click();
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".tree .node").filter({ hasText: "テスト用" })).toHaveCount(0);
});

test("画面の下端の近くで右クリックしても、メニューは画面からはみ出さない", async ({ page }) => {
  await openApp(page);
  const viewport = page.viewportSize()!;
  // 接続先のノードの位置で右クリックしたことにして、座標だけ画面の右下の角にする
  await connectionNode(page).dispatchEvent("contextmenu", { clientX: viewport.width - 2, clientY: viewport.height - 2 });
  const box = await page.getByRole("menu").boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
});

test("境界線をドラッグして、接続先の一覧の幅とエディタの高さを変える", async ({ page }) => {
  await openApp(page);
  for (const [name, dx, dy, key] of [
    ["接続先の一覧の幅", 80, 0, "x"],
    ["エディタの高さ", 0, 60, "y"],
  ] as const) {
    const bar = page.getByRole("separator", { name });
    const before = Number(await bar.getAttribute("aria-valuenow"));
    const box = (await bar.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
    expect(Number(await bar.getAttribute("aria-valuenow"))).toBe(before + (key === "x" ? dx : dy));
  }
});

test("ツリーのクリックでは今のタブの実行先を変えず、「新しいタブで開く」で別の接続先のタブを開く", async ({ page }) => {
  await openApp(page, {
    storage: {
      "rds-data-client.connections": [TEST_CONNECTION, { ...TEST_CONNECTION, id: "conn-2", name: "本番用", production: true }],
      "rds-data-client.tabs": savedTabs([{ title: "A", sql: "SELECT 1" }]),
    },
    sql: [{ match: "SHOW DATABASES", result: { columns: ["name"], rows: [["app"], ["other"]], numberOfRecordsUpdated: 0, elapsedMs: 1 } }],
  });
  const target = page.locator(".target strong");
  const database = page.getByRole("combobox", { name: "実行先のデータベース" });
  const production = page.locator(".tree .node").filter({ hasText: "本番用" }).first();
  await production.click();
  await page.keyboard.press("Enter");
  await expect(page.locator(".tree .node").filter({ hasText: "other" })).toBeVisible();
  await expect(target).toHaveText("テスト用");

  await production.click({ button: "right" });
  await page.getByRole("menuitem", { name: "新しいタブで開く" }).click();
  await expect(target).toHaveText("本番用");
  await expect(database).toHaveValue("");
  await expect(editor(page)).toBeFocused();

  // データベースからも開ける
  await page.locator(".tree .node").filter({ hasText: "other" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "新しいタブで開く" }).click();
  await expect(database).toHaveValue("other");

  // 元のタブは、元の接続先のまま
  await page.locator(".tab-title").filter({ hasText: "A" }).click();
  await expect(target).toHaveText("テスト用");
  await expect(database).toHaveValue("app");
  await page.locator(".cm-content:visible").click();
  await page.keyboard.press("Control+Enter");
  await expect
    .poll(async () => (await tauriCalls(page)).filter((c) => c.args.sql === "SELECT 1").map((c) => (c.args.conn as { database: string }).database))
    .toEqual(["app"]);
});

test("トランザクション中は、新しいタブは開けるが、接続先の編集・削除はできない", async ({ page }) => {
  await openApp(page, { storage: { "rds-data-client.tabs": savedTabs([{ title: "A", sql: "SELECT 1" }]) } });
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByRole("button", { name: "ROLLBACK" })).toBeVisible();
  await connectionNode(page).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "編集" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "削除" })).toBeDisabled();
  await snap(page, "tree-menu-in-transaction");
  await page.getByRole("menuitem", { name: "新しいタブで開く" }).click();
  await expect(page.locator(".tab-list .tab")).toHaveCount(2);
});
