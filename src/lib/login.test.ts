import { describe, expect, it } from "vitest";
import type { CommandError } from "./api";
import {
  isLoggedOut,
  isLoginErrorFor,
  loggedOutProfiles,
  markFailed,
  markReached,
  needsLoginRecheck,
  createLoginBook,
  setLoginStatus,
  startLoginQuery,
  type LoginStatuses,
} from "./login";

const err = (login: CommandError["login"]): CommandError => ({
  kind: login ? "login_expired" : "other",
  code: null,
  message: "",
  hint: null,
  login,
});

describe("isLoggedOut", () => {
  it("未ログインと分かっているときだけ true", () => {
    const s: LoginStatuses = { a: "logged_out", b: "logged_in", c: "checking", d: "unknown", "": "logged_out" };
    expect(isLoggedOut(s, "a")).toBe(true);
    expect(isLoggedOut(s, "")).toBe(true); // 既定のプロファイル
    expect(isLoggedOut(s, "b")).toBe(false);
    expect(isLoggedOut(s, "c")).toBe(false);
    expect(isLoggedOut(s, "d")).toBe(false);
    expect(isLoggedOut(s, "missing")).toBe(false);
    expect(isLoggedOut(s, null)).toBe(false); // 実行先がない
  });
});

describe("markFailed", () => {
  it("ログイン切れのエラーなら、そのプロファイルを未ログインにする", () => {
    const b = createLoginBook({ stg: "logged_in" });
    markFailed(b, err({ method: "console", profile: "stg" }));
    expect(b.statuses.stg).toBe("logged_out");
  });

  it("既定のプロファイルは空文字のキーにする", () => {
    const b = createLoginBook({});
    markFailed(b, err({ method: "sso", profile: null }));
    expect(b.statuses[""]).toBe("logged_out");
  });

  it("ログイン切れでないエラーでは変えない", () => {
    const b = createLoginBook({ stg: "logged_in" });
    markFailed(b, err(null));
    markFailed(b, err(undefined));
    expect(b.statuses).toEqual({ stg: "logged_in" });
  });
});

describe("markReached", () => {
  it("未ログインだったらログイン済みにし、それ以外は変えない", () => {
    const b = createLoginBook({ a: "logged_out", b: "unknown", c: "checking" });
    markReached(b, "a");
    markReached(b, "b");
    markReached(b, "c");
    markReached(b, null);
    expect(b.statuses).toEqual({ a: "logged_in", b: "unknown", c: "checking" });
  });
});

describe("startLoginQuery", () => {
  it("問い合わせている間に書き換わったら、その応答は使わない", () => {
    const b = createLoginBook({ stg: "logged_out" });
    const apply = startLoginQuery(b, "stg");
    // 問い合わせ中にログインが終わった
    setLoginStatus(b, "stg", "logged_in");
    apply("logged_out");
    expect(b.statuses.stg).toBe("logged_in");
  });

  it("問い合わせている間にログイン切れのエラーが返ったら、その応答は使わない", () => {
    const b = createLoginBook({ stg: "logged_in" });
    const apply = startLoginQuery(b, "stg");
    markFailed(b, err({ method: "sso", profile: "stg" }));
    apply("logged_in");
    expect(b.statuses.stg).toBe("logged_out");
  });

  it("問い合わせている間に SQL が届いてログイン済みになったら、その応答は使わない", () => {
    const b = createLoginBook({ stg: "logged_out" });
    const apply = startLoginQuery(b, "stg");
    markReached(b, "stg");
    apply("logged_out");
    expect(b.statuses.stg).toBe("logged_in");
  });

  it("ほかのプロファイルの書き換えは関係しない", () => {
    const b = createLoginBook({ stg: "logged_in", dev: "logged_out" });
    const dev = startLoginQuery(b, "dev");
    markFailed(b, err({ method: "sso", profile: "stg" }));
    dev("logged_in");
    expect(b.statuses.dev).toBe("logged_in");
  });

  it("あとから始めた問い合わせの応答が先に返ったら、古い問い合わせの応答は使わない", () => {
    const b = createLoginBook({ stg: "logged_out" });
    const older = startLoginQuery(b, "stg");
    const newer = startLoginQuery(b, "stg");
    newer("logged_in");
    older("logged_out");
    expect(b.statuses.stg).toBe("logged_in");
  });

  it("古い問い合わせの応答が先に返っても、あとから始めた問い合わせの応答は使う", () => {
    const b = createLoginBook({ stg: "logged_in" });
    const older = startLoginQuery(b, "stg");
    // 古い問い合わせのあとにログアウトして、確かめ直した
    setLoginStatus(b, "stg", "logged_out");
    const newer = startLoginQuery(b, "stg");
    older("logged_in");
    newer("logged_out");
    expect(b.statuses.stg).toBe("logged_out");
  });
});

describe("loggedOutProfiles", () => {
  it("未ログインのプロファイルだけを返す", () => {
    expect(loggedOutProfiles({ a: "logged_out", b: "logged_in", "": "logged_out" })).toEqual(["a", ""]);
  });
});

describe("isLoginErrorFor", () => {
  it("同じプロファイルのログイン切れのエラーだけ true", () => {
    expect(isLoginErrorFor(err({ method: "console", profile: "stg" }), "stg")).toBe(true);
    expect(isLoginErrorFor(err({ method: "sso", profile: null }), "")).toBe(true); // 既定のプロファイル
    expect(isLoginErrorFor(err({ method: "console", profile: "stg" }), "prd")).toBe(false);
    expect(isLoginErrorFor(err(null), "stg")).toBe(false); // COMMIT の結果が不明など、ほかのエラー
    expect(isLoginErrorFor(null, "stg")).toBe(false);
  });
});

describe("needsLoginRecheck", () => {
  it("ログイン切れと判定できなかった認証のエラーだけ true", () => {
    expect(needsLoginRecheck({ ...err(null), kind: "credentials" })).toBe(true);
    expect(needsLoginRecheck(err({ method: "console", profile: "stg" }))).toBe(false); // 判定済み
    expect(needsLoginRecheck(err(null))).toBe(false); // SQL のエラーなど
  });
});
