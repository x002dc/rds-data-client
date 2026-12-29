import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { loginStatus, type CommandError } from "@/lib/api";
import { useLoginStatus } from "./useLoginStatus";

vi.mock("@/lib/api", () => ({ loginStatus: vi.fn() }));
const mockedLoginStatus = vi.mocked(loginStatus);

/** 問い合わせの応答（Promise の後続）がすべて反映されるまで待つ。 */
const settle = () => new Promise((resolve) => setTimeout(resolve));

const error = (fields: Partial<CommandError>): CommandError => ({
  kind: "other",
  code: null,
  message: "",
  hint: null,
  login: null,
  ...fields,
});

/** テストごとに作る watch のスコープ。テストが終わったら止める（ほかのテストに watch を残さないように）。 */
let scope = effectScope();

function setup(initial: string[]) {
  const profiles = ref(initial);
  const login = scope.run(() => useLoginStatus(() => profiles.value));
  if (!login) throw new Error("スコープが止まっています");
  return { profiles, login };
}

beforeEach(() => {
  scope = effectScope();
  mockedLoginStatus.mockReset();
  mockedLoginStatus.mockResolvedValue("logged_in");
});

afterEach(() => scope.stop());

describe("useLoginStatus", () => {
  it("起動時に、接続先のプロファイルを 1 つずつ確かめる（同じプロファイルは 1 回だけ）", async () => {
    const { login } = setup(["dev", "dev", ""]);
    expect(login.loginStatuses).toEqual({ dev: "checking", "": "checking" });
    await settle();
    expect(mockedLoginStatus.mock.calls).toEqual([["dev"], [""]]);
    expect(login.loginStatuses).toEqual({ dev: "logged_in", "": "logged_in" });
  });

  it("接続先を追加したら、まだ確かめていないプロファイルだけを確かめる", async () => {
    const { profiles, login } = setup(["dev"]);
    await settle();
    mockedLoginStatus.mockClear();
    mockedLoginStatus.mockResolvedValue("logged_out");
    profiles.value = ["dev", "prod"];
    await nextTick();
    await settle();
    expect(mockedLoginStatus.mock.calls).toEqual([["prod"]]);
    expect(login.isLoggedOut("prod")).toBe(true);
    expect(login.isLoggedOut("dev")).toBe(false);
  });

  it("確かめられなかったら、不明にする（操作は止めない）", async () => {
    mockedLoginStatus.mockRejectedValue(error({ message: "失敗" }));
    const { login } = setup(["dev"]);
    await settle();
    expect(login.loginStatuses.dev).toBe("unknown");
    expect(login.isLoggedOut("dev")).toBe(false);
  });

  it("ログイン切れのエラーなら未ログインにし、AWS に届いたらログイン済みに戻す", async () => {
    const { login } = setup(["dev"]);
    await settle();
    login.onAwsError(error({ kind: "login_expired", login: { profile: "dev", method: "sso" } }), "dev");
    expect(login.isLoggedOut("dev")).toBe(true);
    login.markReached("dev");
    expect(login.loginStatuses.dev).toBe("logged_in");
  });

  it("認証情報を読めなかったが判定できないエラーなら、そのプロファイルを確かめ直す", async () => {
    const { login } = setup(["dev"]);
    await settle();
    mockedLoginStatus.mockClear();
    mockedLoginStatus.mockResolvedValue("logged_out");
    login.onAwsError(error({ kind: "credentials" }), "dev");
    // 確かめる間は今の状態のまま
    expect(login.loginStatuses.dev).toBe("logged_in");
    await settle();
    expect(mockedLoginStatus.mock.calls).toEqual([["dev"]]);
    expect(login.loginStatuses.dev).toBe("logged_out");
  });

  it("画面に戻ったときの確かめ直しは、未ログインのプロファイルだけを問い合わせる", async () => {
    const { login } = setup(["dev", "prod"]);
    await settle();
    login.setLoginStatus("prod", "logged_out");
    mockedLoginStatus.mockClear();
    login.recheckLoggedOut();
    await settle();
    expect(mockedLoginStatus.mock.calls).toEqual([["prod"]]);
    expect(login.loginStatuses.prod).toBe("logged_in");
  });
});
