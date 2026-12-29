import { expect, test, type Page } from "@playwright/test";
import { editor, openApp, savedTabs, snap, tauriCalls } from "./support/app";

const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;

/** 画面に出ている文字と、title・aria-label・placeholder に残っている日本語。言語の名前（日本語）は除く。 */
async function japaneseTexts(page: Page): Promise<string[]> {
  const texts = await page.evaluate(() => {
    const found = document.body.innerText.split("\n");
    for (const el of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const name of ["title", "aria-label", "placeholder"]) found.push(el.getAttribute(name) ?? "");
    }
    return found;
  });
  return texts.filter((t) => JAPANESE.test(t) && t.trim() !== "日本語");
}

const CONNECTION = {
  id: "conn-1",
  name: "test",
  profile: "",
  region: "ap-northeast-1",
  resourceArn: "arn:aws:rds:ap-northeast-1:000000000000:cluster:test",
  secretArn: "arn:aws:secretsmanager:ap-northeast-1:000000000000:secret:test",
  engine: "mysql",
  production: false,
};

test("設定で英語に切り替えると、すぐに画面全体に反映され、次に開いたときも英語になる", async ({ page }) => {
  const column = (name: string, key: string) => ["app", "users", name, "BASE TABLE", "int", "int", "NO", key, null, ""];
  await openApp(page, {
    storage: {
      "rds-data-client.connections": [CONNECTION],
      "rds-data-client.tabs": savedTabs([{ title: "users", sql: "SELECT id FROM users" }]),
    },
    sql: [
      { match: "information_schema", result: { columns: [], rows: [column("id", "PRI")], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
      { match: "FROM users", result: { columns: ["id"], rows: [[1], [2]], numberOfRecordsUpdated: 0, elapsedMs: 3 } },
    ],
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  const row = page.locator(".result tbody tr").first();
  await expect(row.locator(".rownum")).toHaveAttribute("title", /行を選ぶ/);

  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("radio", { name: "English" }).check();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("tab", { name: "General" })).toBeVisible();
  await snap(page, "language-settings-en");
  for (const tab of ["Result table", "Connection tree"]) await settings.getByRole("tab", { name: tab }).click();
  await settings.getByRole("button", { name: "Close" }).click();

  await expect(page.getByRole("button", { name: "Run", exact: false }).first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // 描き直しを省いている結果の行（v-memo）も切り替わる
  await expect(row.locator(".rownum")).toHaveAttribute("title", /^Select the row/);
  await snap(page, "language-main-en");

  await page.reload();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  // Rust 側にも伝わっている
  expect((await tauriCalls(page)).filter((c) => c.cmd === "set_language").map((c) => c.args.language)).toEqual(["en"]);
  expect(await japaneseTexts(page)).toEqual([]);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("radio", { name: "日本語" }).check();
  await expect(page.getByRole("dialog", { name: "設定" })).toBeVisible();
});

test("整形できなかった案内は、言語を切り替えたあとでも整形に成功すると消える", async ({ page }) => {
  await openApp(page, { storage: { "rds-data-client.tabs": savedTabs([{ title: "q", sql: "select 'abc" }]) } });
  const status = page.locator(".toolbar .status");
  await page.getByRole("button", { name: "整形" }).click();
  await expect(status).toContainText("SQL を整形できませんでした");

  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("radio", { name: "English" }).check();
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("'");
  await page.getByRole("button", { name: "Format" }).click();
  await expect(status).toHaveText("");
});

test.describe("OS の言語が日本語でないとき", () => {
  test.use({ locale: "en-US" });

  test("最初から英語で表示し、選ぶまでは言語を保存しない", async ({ page }) => {
    await openApp(page, { storage: { "rds-data-client.connections": [] } });
    await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
    expect(await japaneseTexts(page)).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem("rds-data-client.language"))).toBeNull();
  });

  test("狭い画面でも、英語のツールバーとダイアログが収まる", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await openApp(page, { storage: { "rds-data-client.connections": [CONNECTION], "rds-data-client.tabs": savedTabs([{ title: "q", sql: "DELETE FROM users" }]) } });
    await page.getByRole("button", { name: "BEGIN" }).click();
    await expect(page.getByRole("button", { name: "ROLLBACK" })).toBeInViewport({ ratio: 1 });
    await snap(page, "language-toolbar-en");
    await editor(page).click();
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("heading", { name: "Run this SQL?" })).toBeVisible();
    await snap(page, "language-confirm-en");
    expect(await japaneseTexts(page)).toEqual([]);
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "ROLLBACK" }).click();
    await page.getByRole("button", { name: "Add connection" }).click();
    await expect(page.getByRole("heading", { name: "Add connection" })).toBeVisible();
    await snap(page, "language-connection-en");
    expect(await japaneseTexts(page)).toEqual([]);
  });
});
