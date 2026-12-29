import { expect, test, type Page } from "@playwright/test";
import type { ClusterSummary, SecretSummary } from "../src/lib/api";
import { openApp, snap } from "./support/app";

const cluster = (identifier: string, engine: string, managed = false): ClusterSummary => ({
  identifier,
  arn: `arn:aws:rds:ap-northeast-1:000000000000:cluster:${identifier}`,
  engine,
  engineVersion: "1.0",
  status: "available",
  dataApiEnabled: true,
  masterUserSecretArn: managed ? secretArn(`${identifier}-master`) : null,
});
const secretArn = (name: string) => `arn:aws:secretsmanager:ap-northeast-1:000000000000:secret:${name}`;
const secret = (name: string, description: string | null = null): SecretSummary => ({ name, arn: secretArn(name), description });

const clusters = [
  cluster("shop-stg", "aurora-mysql"),
  cluster("shop-prd", "aurora-mysql"),
  cluster("report-stg", "aurora-postgresql", true),
];
/** 多いとき（取得の上限の 1,000 件）でも使えるかを見る。 */
const secrets = [
  secret("report-stg-master"),
  secret("batch", `${"長い説明".repeat(15)} nightly`),
  ...Array.from({ length: 998 }, (_, i) => secret(`app-${i}`)),
];

/** 接続先の追加を開き、一覧を取得する。 */
async function openForm(page: Page) {
  await openApp(page, {
    resources: {
      clusters: { status: "ok", value: { items: clusters, truncated: false } },
      secrets: { status: "ok", value: { items: secrets, truncated: false } },
    },
  });
  await page.getByRole("button", { name: "接続先を追加" }).first().click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByLabel("リージョン").fill("ap-northeast-1");
  await dialog.getByRole("button", { name: "クラスターとシークレットを取得" }).click();
  return dialog;
}

test("クラスターを文字で絞り込んで選ぶと、ARN・エンジン・管理シークレットが入る", async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: "クラスターを一覧から選ぶ" }).click();
  const options = dialog.getByRole("listbox").getByRole("option");
  await expect(options).toHaveCount(3);
  await expect(dialog.getByPlaceholder("絞り込み")).toBeFocused();
  await page.keyboard.type("STG report");
  await expect(options).toHaveText([/^report-stg/]);
  await snap(page, "cluster-filter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  await expect(options).toHaveCount(0);
  await expect(dialog.locator("#conn-resource-arn")).toHaveValue(clusters[2].arn);
  await expect(dialog.locator("#conn-secret-arn")).toHaveValue(secretArn("report-stg-master"));
  await expect(dialog.locator("#conn-engine")).toHaveValue("postgresql");
  await expect(dialog.getByRole("button", { name: /^クラスターを一覧から選ぶ: report-stg/ })).toBeFocused();

  // 開き直すと、絞り込みは消えている
  await page.keyboard.press("Enter");
  await expect(options).toHaveCount(3);
});

test("シークレットは切り詰めた説明の全文からも探し、クリックで選べる", async ({ page }) => {
  const dialog = await openForm(page);
  const trigger = dialog.getByRole("button", { name: "シークレットを一覧から選ぶ" });
  await trigger.click();
  await expect(dialog.getByRole("listbox").getByRole("option")).toHaveCount(1000);
  await page.keyboard.type("nightly");
  await expect(dialog.getByRole("listbox").getByRole("option")).toHaveCount(1);
  await dialog.getByRole("listbox").getByRole("option").click();
  await expect(dialog.locator("#conn-secret-arn")).toHaveValue(secretArn("batch"));
});

test("一致しないときの Enter では保存せず、Esc では一覧だけを閉じる", async ({ page }) => {
  const dialog = await openForm(page);
  // 保存できる状態にしておく（Enter で送信されれば、ダイアログが閉じて気づける）
  await dialog.locator("#conn-resource-arn").fill(clusters[0].arn);
  await dialog.locator("#conn-secret-arn").fill(secretArn("app-1"));
  await dialog.locator("#conn-engine").selectOption("mysql");
  await expect(dialog.getByRole("button", { name: "保存" })).toBeEnabled();

  await dialog.getByRole("button", { name: /^クラスターを一覧から選ぶ/ }).click();
  await page.keyboard.type("zzz");
  await expect(dialog.getByText("一致するものがありません")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(dialog.getByPlaceholder("絞り込み")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByPlaceholder("絞り込み")).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^クラスターを一覧から選ぶ/ })).toBeFocused();
  await expect(dialog.locator("#conn-resource-arn")).toHaveValue(clusters[0].arn);
});

test("1,000 件あっても、一覧は選択欄のすぐ下に、画面に収まる高さで出る", async ({ page }) => {
  const dialog = await openForm(page);
  const trigger = dialog.getByRole("button", { name: "シークレットを一覧から選ぶ" });
  await trigger.click();
  await expect(dialog.getByRole("listbox").getByRole("option")).toHaveCount(1000);
  await snap(page, "secret-list");
  // 件数が多くても、一覧は選択欄のすぐ下に、画面に収まる高さで出る
  const [triggerBox, listBox] = [await trigger.boundingBox(), await dialog.locator(".filter-select .content").boundingBox()];
  expect(Math.round(listBox!.x)).toBe(Math.round(triggerBox!.x));
  expect(listBox!.width).toBeGreaterThanOrEqual(Math.floor(triggerBox!.width));
  expect(listBox!.height).toBeLessThanOrEqual(320);
});

test("Tab で選択欄に移り、キーボードだけで開いて選べる", async ({ page }) => {
  const dialog = await openForm(page);
  await expect(dialog.getByRole("button", { name: "シークレットを一覧から選ぶ" })).toBeVisible();
  await dialog.getByRole("button", { name: "クラスターとシークレットを取得" }).focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "クラスターを一覧から選ぶ" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByPlaceholder("絞り込み")).toBeFocused();
  await page.keyboard.type("prd");
  await expect(dialog.getByRole("listbox").getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog.locator("#conn-resource-arn")).toHaveValue(clusters[1].arn);
});

test("日本語入力の変換中の Enter と Esc では、選びも閉じもしない", async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: "クラスターを一覧から選ぶ" }).click();
  const query = dialog.getByPlaceholder("絞り込み");
  await expect(query).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // WebKit と同じく、変換を終えたあとに keyCode が 229 の keydown を送る
  for (const key of ["Enter", "Escape"]) {
    await query.evaluate((el, key) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: 229, bubbles: true, cancelable: true }));
    }, key);
  }
  await expect(query).toBeVisible();
  await expect(dialog.locator("#conn-resource-arn")).toHaveValue("");
});

test("一覧を開いたまま Shift+Tab で選択欄に戻っても、Esc では一覧だけを閉じる", async ({ page }) => {
  const dialog = await openForm(page);
  const trigger = dialog.getByRole("button", { name: "シークレットを一覧から選ぶ" });
  await trigger.click();
  await expect(dialog.getByPlaceholder("絞り込み")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog.getByPlaceholder("絞り込み")).toBeHidden();
  await expect(dialog).toBeVisible();

  // 一覧を閉じていれば、Esc は今までどおりダイアログを閉じる
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("スクロールする一覧でも、Tab で一覧の枠に止まらない", async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByRole("button", { name: "シークレットを一覧から選ぶ" }).click();
  await expect(dialog.getByPlaceholder("絞り込み")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.locator("#conn-secret-arn")).toBeFocused();
});
