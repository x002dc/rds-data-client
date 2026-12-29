import { expect, test } from "@playwright/test";
import { editor, openApp, savedTabs, snap, tauriCalls, type SqlRule } from "./support/app";

/** users テーブル（主キーは id）の列の取得と、SELECT・更新系の文の応答。 */
const RULES: SqlRule[] = [
  {
    match: "information_schema\\.COLUMNS c",
    result: {
      columns: ["COLUMN_NAME", "DATA_TYPE", "COLUMN_KEY", "TABLE_TYPE", "COLUMN_TYPE", "EXTRA"],
      rows: [
        ["id", "int", "PRI", "BASE TABLE", "int", ""],
        ["name", "varchar", "", "BASE TABLE", "varchar(50)", ""],
      ],
      numberOfRecordsUpdated: 0,
      elapsedMs: 1,
    },
  },
  {
    match: "^SELECT \\* FROM users",
    result: {
      columns: ["id", "name"],
      rows: [
        [1, "alice"],
        [2, "bob"],
      ],
      numberOfRecordsUpdated: 0,
      elapsedMs: 3,
    },
  },
  { match: "^(UPDATE|DELETE|INSERT)", result: { columns: [], rows: [], numberOfRecordsUpdated: 1, elapsedMs: 1 } },
];

/** users の結果を出して、編集できるようになるまで待つ。 */
async function openUsers(page: import("@playwright/test").Page, rules: SqlRule[], commitError?: SqlRule["error"]) {
  await openApp(page, {
    storage: { "rds-data-client.tabs": savedTabs([{ title: "users", sql: "SELECT * FROM users" }]) },
    sql: [...rules, ...RULES],
    commitError,
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("編集: users")).toBeVisible();
}

/** alice の name を変え、bob の行を削除する（保存すると DELETE → UPDATE の順に実行する）。 */
async function editTwoRows(page: import("@playwright/test").Page) {
  await page.getByRole("cell", { name: "alice" }).dblclick();
  await page.getByLabel("name の値").fill("alice2");
  await page.keyboard.press("Enter");
  await page.getByRole("cell", { name: "bob" }).click();
  await page.getByRole("button", { name: "行を削除" }).click();
  await page.getByRole("button", { name: "変更を保存" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "実行する" }).click();
}

const commands = async (page: import("@playwright/test").Page) => (await tauriCalls(page)).map((c) => c.cmd);

test("セルの変更・行の削除・行の追加を、確認してから 1 つのトランザクションで保存する", async ({ page }) => {
  await openUsers(page, []);

  // セルを変更する
  await page.getByRole("cell", { name: "alice" }).dblclick();
  await page.getByLabel("name の値").fill("alice2");
  await page.keyboard.press("Enter");
  await expect(page.getByText("未保存の変更 1 件")).toBeVisible();

  // 行を削除する
  await page.getByRole("cell", { name: "bob" }).click();
  await page.getByRole("button", { name: "行を削除" }).click();
  await expect(page.getByRole("button", { name: "削除を取り消す" })).toBeVisible();

  // 行を追加して、id だけ入れる（name は既定値）
  await page.getByRole("button", { name: "行を追加" }).click();
  await page.getByLabel("id の値").fill("3");
  await page.keyboard.press("Enter");
  await expect(page.getByText("未保存の変更 3 件")).toBeVisible();
  await snap(page, "grid-edit-pending");

  await page.getByRole("button", { name: "変更を保存" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("UPDATE users SET `name` = 'alice2' WHERE `id` = '1';");
  await expect(dialog).toContainText("DELETE FROM users WHERE `id` = '2';");
  await expect(dialog).toContainText("INSERT INTO users (`id`) VALUES ('3');");
  await snap(page, "grid-edit-confirm");
  await dialog.getByRole("button", { name: "実行する" }).click();

  await expect(page.locator(".status")).toHaveText("3 件の変更を保存しました");
  await expect(page.getByText("未保存の変更")).toBeHidden();

  const calls = (await tauriCalls(page)).filter((c) => c.cmd !== "login_status" && !String(c.args.sql ?? "").includes("information_schema"));
  const saving = calls.slice(calls.findIndex((c) => c.cmd === "begin_transaction"));
  expect(saving.map((c) => [c.cmd, c.args.sql ?? null, c.args.parameters ?? null, c.args.transactionId ?? null])).toEqual([
    ["begin_transaction", null, null, null],
    // 数値の主キーは、列の型に変換して比べる
    ["execute_sql", "DELETE FROM users WHERE `id` = CAST(:p1 AS SIGNED)", [{ name: "p1", value: "2" }], "tx-1"],
    [
      "execute_sql",
      "UPDATE users SET `name` = :p1 WHERE `id` = CAST(:p2 AS SIGNED)",
      [
        { name: "p1", value: "alice2" },
        { name: "p2", value: "1" },
      ],
      "tx-1",
    ],
    ["execute_sql", "INSERT INTO users (`id`) VALUES (:p1)", [{ name: "p1", value: "3" }], "tx-1"],
    ["commit_transaction", null, null, "tx-1"],
    // 保存したら、同じ SQL で結果を取り直す
    ["execute_sql", "SELECT * FROM users", [], null],
  ]);
});

test("NULL にする・変更を破棄する。確認でキャンセルしたら何も実行しない", async ({ page }) => {
  await openUsers(page, []);

  await page.getByRole("cell", { name: "bob" }).click();
  await page.getByRole("button", { name: "NULL にする" }).click();
  await expect(page.getByRole("cell", { name: "NULL" })).toBeVisible();
  // NULL のセルの入力欄は空で、NULL と薄く出す。入力せずに閉じたら NULL のまま
  await page.getByRole("cell", { name: "NULL" }).dblclick();
  await expect(page.getByLabel("name の値")).toHaveValue("");
  await expect(page.getByLabel("name の値")).toHaveAttribute("placeholder", "NULL");
  // 入力して消したら、空にして確定すると空文字になるので NULL とは出さない
  await page.keyboard.type("a");
  await page.keyboard.press("Backspace");
  await expect(page.getByLabel("name の値")).not.toHaveAttribute("placeholder", "NULL");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("cell", { name: "NULL" })).toBeVisible();
  await page.getByRole("button", { name: "変更を保存" }).click();
  await expect(page.getByRole("dialog")).toContainText("UPDATE users SET `name` = NULL WHERE `id` = '2';");
  await page.getByRole("dialog").getByRole("button", { name: "キャンセル" }).click();
  await expect(page.locator(".status")).toHaveText("保存を取り消しました");
  expect((await tauriCalls(page)).some((c) => c.cmd === "begin_transaction")).toBe(false);

  await page.getByRole("button", { name: "変更を破棄" }).click();
  await expect(page.getByRole("cell", { name: "bob" })).toBeVisible();
  await expect(page.getByText("未保存の変更")).toBeHidden();
});

test("キーボードでセルを選んで編集する", async ({ page }) => {
  await openUsers(page, []);

  await page.getByRole("cell", { name: "alice" }).click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("F2");
  await expect(page.getByLabel("name の値")).toHaveValue("bob");
  await page.keyboard.type("x");
  // Esc で編集をやめる
  await page.keyboard.press("Escape");
  await expect(page.getByRole("cell", { name: "bob", exact: true })).toBeVisible();
  await expect(page.getByText("未保存の変更")).toBeHidden();
});

// 行は表示が変わったときだけ描き直す（v-memo）。同じ行の変更はその場で書き換わるので、描き直しが漏れないかを確かめる。
// 「NULL にする」は選択も編集中のセルも変えずに、行の変更だけを書き換える
test("変更した行のセルを NULL にしたり元に戻したりすると、表示がそのたびに変わる", async ({ page }) => {
  await openUsers(page, []);
  const cell = page.locator("td.selected");

  await page.getByRole("cell", { name: "alice" }).click();
  await page.keyboard.press("F2");
  await page.getByLabel("name の値").fill("alice2");
  await page.keyboard.press("Enter");
  await expect(cell).toHaveText("alice2");

  // 変更のある行（行の変更のオブジェクトがある）の、同じセルを NULL にする
  await page.getByRole("button", { name: "NULL にする" }).click();
  await expect(cell).toHaveText("NULL");
  await expect(cell).toHaveClass(/changed/);

  // 元の値に戻すと、変更ではなくなる（ボタンにフォーカスが移ったので、セルをクリックし直してから F2 を押す）
  await cell.click();
  await page.keyboard.press("F2");
  await page.getByLabel("name の値").fill("alice");
  await page.keyboard.press("Enter");
  await expect(cell).toHaveText("alice");
  await expect(cell).not.toHaveClass(/changed/);
  await expect(page.getByText("未保存の変更")).toBeHidden();

  // 選択を動かすと、前の行の選択の表示が消える
  await page.keyboard.press("ArrowDown");
  await expect(cell).toHaveText("bob");
  await expect(page.locator("td.selected")).toHaveCount(1);
});

test("JOIN の結果は表示専用で、理由を出す", async ({ page }) => {
  await openApp(page, {
    storage: {
      "rds-data-client.tabs": savedTabs([{ title: "join", sql: "SELECT * FROM users u JOIN orders o ON o.user_id = u.id" }]),
    },
  });
  await editor(page).click();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("表示専用: JOIN を含む SELECT の結果は編集できません")).toBeVisible();
  await expect(page.getByRole("button", { name: "行を追加" })).toBeHidden();
});

test("途中の文が失敗したら ROLLBACK し、何も保存しない（編集は残る）", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", error: { kind: "other", code: "BadRequestException", message: "Data too long", hint: null } },
  ]);
  await editTwoRows(page);
  await expect(page.getByText("変更は保存していません（ロールバックしました）。")).toBeVisible();
  const cmds = await commands(page);
  expect(cmds).toContain("rollback_transaction");
  expect(cmds).not.toContain("commit_transaction");
  await expect(page.getByText("未保存の変更 2 件")).toBeVisible();
});

test("対象の行が 0 行なら失敗として ROLLBACK する", async ({ page }) => {
  await openUsers(page, [
    { match: "^DELETE", result: { columns: [], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
  ]);
  await editTwoRows(page);
  await expect(page.getByText(/対象の行が 0 行でした/)).toBeVisible();
  const cmds = await commands(page);
  expect(cmds).toContain("rollback_transaction");
  expect(cmds).not.toContain("commit_transaction");
});

test("トランザクションの中で途中まで実行して失敗したら、編集を破棄して保存し直せなくする", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", error: { kind: "other", code: "BadRequestException", message: "Data too long", hint: null } },
  ]);
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByText("トランザクション中", { exact: true })).toBeVisible();
  await editTwoRows(page);
  await expect(page.getByText(/1 文はトランザクションの中で実行済みのため、保存していない編集は破棄しました/)).toBeVisible();
  await expect(page.getByText(/表示専用: トランザクションの中で途中まで保存したため/)).toBeVisible();
  await expect(page.getByRole("button", { name: "変更を保存" })).toBeHidden();
  // 自動のトランザクションは使わない（利用者のトランザクションの中で実行する）
  const cmds = await commands(page);
  expect(cmds.filter((c) => c === "begin_transaction")).toHaveLength(1);
  expect(cmds).not.toContain("rollback_transaction");
});

test("保存の COMMIT の結果が分からなければ、編集を破棄して保存し直せなくする", async ({ page }) => {
  // AWS の応答がない通信エラー（コードなし）は、コミット済みのことがある
  await openUsers(page, [], { kind: "other", code: null, message: "dispatch failure: io error", hint: null });
  await editTwoRows(page);
  await expect(page.getByText(/保存できたかどうか分かりません。保存していない編集は破棄しました/)).toBeVisible();
  await expect(page.getByText(/表示専用: 保存できたかどうか分からないため/)).toBeVisible();
  await expect(page.getByRole("button", { name: "変更を保存" })).toBeHidden();
  expect(await commands(page)).not.toContain("rollback_transaction");
});

test("保存の COMMIT が実行されなかったら（ログイン切れなど）、ROLLBACK して編集は残す", async ({ page }) => {
  await openUsers(page, [], { kind: "sso_expired", code: null, message: "the SSO session has expired", hint: null });
  await editTwoRows(page);
  await expect(page.getByText(/変更は保存されていません。/)).toBeVisible();
  expect(await commands(page)).toContain("rollback_transaction");
  await expect(page.getByText("未保存の変更 2 件")).toBeVisible();
});

test("トランザクションの中で最初の文がエラーになったら、編集を残し、トランザクションの状態を確かめるよう案内する", async ({ page }) => {
  await openUsers(page, [
    { match: "^DELETE", error: { kind: "other", code: "BadRequestException", message: "Lock wait timeout", hint: null } },
  ]);
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByText("トランザクション中", { exact: true })).toBeVisible();
  await editTwoRows(page);
  // MySQL でもデッドロックなどではトランザクション全体が取り消されるので、続いているとは言い切らない
  await expect(page.getByText(/デッドロックなどのエラーではトランザクション全体が取り消されます/)).toBeVisible();
  await expect(page.getByText("未保存の変更 2 件")).toBeVisible();
});

test("トランザクションの中で文の応答が届かなければ、実行済みとして数えて保存し直せなくする", async ({ page }) => {
  // AWS の応答がない通信エラー（コードなし）は、DB で実行されたことがある
  await openUsers(page, [{ match: "^UPDATE", error: { kind: "other", code: null, message: "dispatch failure: io error", hint: null } }]);
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByText("トランザクション中", { exact: true })).toBeVisible();
  await editTwoRows(page);
  await expect(page.getByText(/2 文はトランザクションの中で実行済み（最後の文は、実行されたかどうか分かりません）/)).toBeVisible();
  await expect(page.getByText(/ROLLBACK で取り消してください/)).toBeVisible();
  await expect(page.getByRole("button", { name: "変更を保存" })).toBeHidden();
});

test("保存の COMMIT でトランザクションが時間切れなら、保存されていないことを伝える", async ({ page }) => {
  await openUsers(page, [], { kind: "transaction_not_found", code: "BadRequestException", message: "Transaction not found", hint: null });
  await editTwoRows(page);
  await expect(page.getByText(/変更は保存されていません（トランザクションが時間切れで終了しました）/)).toBeVisible();
  await expect(page.getByText("未保存の変更 2 件")).toBeVisible();
});

test("MySQL の UPDATE が 0 行なら行があるかを確かめ、なければ失敗として ROLLBACK する", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", result: { columns: [], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
    { match: "^SELECT 1 FROM users", result: { columns: ["1"], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
  ]);
  await editTwoRows(page);
  await expect(page.getByText(/対象の行が 0 行でした: UPDATE users/)).toBeVisible();
  const cmds = await commands(page);
  expect(cmds).toContain("rollback_transaction");
  expect(cmds).not.toContain("commit_transaction");
});

test("MySQL の UPDATE が 0 行でも、行があれば（値が同じだっただけなので）保存する", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", result: { columns: [], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
    { match: "^SELECT 1 FROM users", result: { columns: ["1"], rows: [[1]], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
  ]);
  await editTwoRows(page);
  await expect(page.locator(".status")).toHaveText("2 件の変更を保存しました");
  const check = (await tauriCalls(page)).find((c) => String(c.args.sql ?? "").startsWith("SELECT 1 FROM users"));
  // 行の確かめは、同じトランザクションの中で、UPDATE と同じ主キーの条件で行う
  expect([check?.args.sql, check?.args.parameters, check?.args.transactionId]).toEqual([
    "SELECT 1 FROM users WHERE `id` = CAST(:p1 AS SIGNED) FOR UPDATE",
    [{ name: "p1", value: "1" }],
    "tx-1",
  ]);
});

test("MySQL の UPDATE のあとの行の確かめが失敗したら、ROLLBACK し、何も保存しない", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", result: { columns: [], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
    { match: "^SELECT 1 FROM users", error: { kind: "other", code: "BadRequestException", message: "Lock wait timeout", hint: null } },
  ]);
  await editTwoRows(page);
  await expect(page.getByText("Lock wait timeout")).toBeVisible();
  await expect(page.getByText("変更は保存していません（ロールバックしました）。")).toBeVisible();
  const cmds = await commands(page);
  expect(cmds).toContain("rollback_transaction");
  expect(cmds).not.toContain("commit_transaction");
  await expect(page.getByText("未保存の変更 2 件")).toBeVisible();
});

test("トランザクションの中で行の確かめの応答が届かなければ、UPDATE は実行済みとして保存し直せなくする", async ({ page }) => {
  await openUsers(page, [
    { match: "^UPDATE", result: { columns: [], rows: [], numberOfRecordsUpdated: 0, elapsedMs: 1 } },
    // AWS の応答がない通信エラー（コードなし）
    { match: "^SELECT 1 FROM users", error: { kind: "other", code: null, message: "dispatch failure: io error", hint: null } },
  ]);
  await page.getByRole("button", { name: "BEGIN" }).click();
  await expect(page.getByText("トランザクション中", { exact: true })).toBeVisible();
  await editTwoRows(page);
  // DELETE と UPDATE は実行済み。応答が届かなかったのは読み取りの SELECT なので、「実行されたかどうか分かりません」とは言わない
  await expect(page.getByText(/2 文はトランザクションの中で実行済みのため、保存していない編集は破棄しました/)).toBeVisible();
  await expect(page.getByText(/ROLLBACK で取り消してください/)).toBeVisible();
  await expect(page.getByText(/実行されたかどうか分かりません/)).toBeHidden();
  await expect(page.getByRole("button", { name: "変更を保存" })).toBeHidden();
});
