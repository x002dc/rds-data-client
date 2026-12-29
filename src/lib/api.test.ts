import { describe, expect, it } from "vitest";
import {
  classifyCommitError,
  commitFailureNote,
  connectionKey,
  sameConfig,
  toConfig,
  dialectOf,
  secretForCluster,
  sortSecretsForCluster,
  toCommandError,
  type ClusterSummary,
  type CommandError,
  type ConnectionConfig,
} from "./api";

const err = (e: Partial<CommandError>): CommandError => ({ kind: "other", code: null, message: "", hint: null, ...e });

describe("toCommandError", () => {
  it("Rust から返ったエラーは、エラーコードとログインのコマンドを保つ", () => {
    const e = { kind: "sso_expired", code: "X", message: "m", hint: null, login: { method: "sso", profile: "p" } };
    expect(toCommandError(e)).toEqual(e);
  });

  it("エラーコードやログインのコマンドのないエラーは、null で補う", () => {
    expect(toCommandError({ kind: "credentials", message: "m", hint: "h" })).toEqual({
      kind: "credentials",
      code: null,
      message: "m",
      hint: "h",
      login: null,
    });
  });

  it("知らない kind は other にする", () => {
    expect(toCommandError({ kind: "new_kind", code: null, message: "m", hint: null }).kind).toBe("other");
  });

  it("CommandError の形でない値は、other として文字列にする", () => {
    expect(toCommandError("boom")).toEqual({ kind: "other", code: null, message: "boom", hint: null, login: null });
    expect(toCommandError(undefined)).toEqual({ kind: "other", code: null, message: "undefined", hint: null, login: null });
    expect(toCommandError(new Error("x")).kind).toBe("other");
  });
});

describe("commitFailureNote", () => {
  it("COMMIT が実行されていなければ、コミットされていないと伝える", () => {
    expect(commitFailureNote("not_processed", false)).toContain("まだコミットされていません");
  });

  it("やり直した COMMIT が実行されていなければ、前回の結果はまだ分からないと伝える", () => {
    const note = commitFailureNote("not_processed", true);
    expect(note).toContain("まだ分かりません");
    expect(note).not.toContain("まだコミットされていません");
  });

  it("拒否されたときは、やり直しでもコミットされず、トランザクションは破棄されると伝える", () => {
    for (const retried of [false, true]) {
      const note = commitFailureNote("rejected", retried);
      expect(note).toContain("拒否され");
      expect(note).toContain("破棄されます");
      expect(note).not.toContain("トランザクションは続いています");
    }
  });

  it("結果が分からないときは、COMMIT をやり直すよう伝える", () => {
    expect(commitFailureNote("uncertain", false)).toContain("もう一度 COMMIT");
  });
});

describe("classifyCommitError", () => {
  it("AWS の応答がない通信エラーは、コミットされたか分からない", () => {
    expect(classifyCommitError(err({ message: "dispatch failure: timeout" }))).toBe("uncertain");
    expect(classifyCommitError(err({ code: "InternalServerErrorException" }))).toBe("uncertain");
    expect(classifyCommitError(err({ code: "ServiceUnavailableError" }))).toBe("uncertain");
    expect(classifyCommitError(err({ code: "StatementTimeoutException", kind: "statement_timeout" }))).toBe("uncertain");
  });

  it("DB が COMMIT を拒否したときは、コミットされていない", () => {
    expect(classifyCommitError(err({ code: "BadRequestException", message: "deferred constraint violated" }))).toBe("rejected");
    expect(classifyCommitError(err({ code: "DatabaseErrorException", message: "could not serialize access" }))).toBe("rejected");
  });

  it("接続が切れたエラーは、DB のエラーでも分からないとする", () => {
    expect(classifyCommitError(err({ code: "BadRequestException", message: "Communications link failure" }))).toBe("uncertain");
  });

  it("認証や権限のエラーでは、COMMIT は実行されていない", () => {
    expect(classifyCommitError(err({ kind: "sso_expired" }))).toBe("not_processed");
    expect(classifyCommitError(err({ kind: "login_expired" }))).toBe("not_processed");
    expect(classifyCommitError(err({ kind: "credentials" }))).toBe("not_processed");
    expect(classifyCommitError(err({ code: "AccessDeniedException" }))).toBe("not_processed");
    expect(classifyCommitError(err({ code: "ThrottlingException" }))).toBe("not_processed");
  });
});

const cluster = (c: Partial<ClusterSummary>): ClusterSummary => ({
  identifier: "db",
  arn: "arn:aws:rds:ap-northeast-1:123456789012:cluster:db",
  engine: "aurora-postgresql",
  engineVersion: null,
  status: "available",
  dataApiEnabled: true,
  masterUserSecretArn: null,
  ...c,
});

describe("dialectOf", () => {
  it("Aurora のエンジン名から DB エンジンを決める", () => {
    expect(dialectOf("aurora-postgresql")).toBe("postgresql");
    expect(dialectOf("aurora-mysql")).toBe("mysql");
    expect(dialectOf("neptune")).toBe("");
  });
});

describe("secretForCluster", () => {
  const a = cluster({ identifier: "a", masterUserSecretArn: "secret-a" });
  const b = cluster({ identifier: "b", masterUserSecretArn: "secret-b" });
  const all = [a, b];

  it("空なら管理シークレットを入れる", () => {
    expect(secretForCluster("", all, a)).toBe("secret-a");
  });

  it("一覧のどれかのクラスターの管理シークレットのままなら置き換える（ARN を手入力した後も）", () => {
    expect(secretForCluster("secret-a", all, b)).toBe("secret-b");
  });

  it("利用者が選んだシークレットは変えない", () => {
    expect(secretForCluster("my-secret", all, b)).toBe("my-secret");
  });

  it("管理シークレットがないクラスターでは変えない", () => {
    expect(secretForCluster("secret-a", all, cluster({}))).toBe("secret-a");
  });
});

describe("sortSecretsForCluster", () => {
  it("選んだクラスターの管理シークレットを先頭に出す", () => {
    const secrets = ["x", "secret-a", "y"].map((arn) => ({ name: arn, arn, description: null }));
    const sorted = sortSecretsForCluster(secrets, cluster({ masterUserSecretArn: "secret-a" }));
    expect(sorted.map((s) => s.arn)).toEqual(["secret-a", "x", "y"]);
    expect(sortSecretsForCluster(secrets, undefined)).toBe(secrets);
  });
});

describe("接続先", () => {
  const base: ConnectionConfig = {
    profile: "stg",
    region: "ap-northeast-1",
    resourceArn: "arn:cluster",
    secretArn: "arn:secret",
    database: "app",
    engine: "postgresql",
    production: false,
  };

  it("エンジンと本番の設定は、接続先の区別に含めない", () => {
    expect(connectionKey({ ...base, engine: "mysql", production: true })).toBe(connectionKey(base));
  });

  it("プロファイル・リージョン・クラスター・シークレットが変わったら、別の接続先とする", () => {
    for (const change of [{ profile: "prd" }, { region: "us-east-1" }, { resourceArn: "x" }, { secretArn: "y" }]) {
      expect(connectionKey({ ...base, ...change })).not.toBe(connectionKey(base));
    }
  });

  it("接続先の項目に、実行先のデータベースを足す", () => {
    const { database: _, ...fields } = base;
    expect(toConfig(fields, "other")).toEqual({ ...base, database: "other" });
    expect(toConfig({ ...fields, id: "a", name: "A" } as typeof fields, "")).toEqual({ ...base, database: "" });
  });

  it("実行先が同じかは、すべての項目で比べ、キーの順序には左右されない", () => {
    const reordered = Object.fromEntries(Object.entries(base).reverse()) as unknown as ConnectionConfig;
    expect(sameConfig(reordered, base)).toBe(true);
    // 項目ごとに 1 つずつ変える。ConnectionConfig に項目を足すと、ここが型エラーになる（sameConfig の足し忘れに気づくため）
    const changes: { [K in keyof ConnectionConfig]: Pick<ConnectionConfig, K> } = {
      profile: { profile: "prd" },
      region: { region: "us-east-1" },
      resourceArn: { resourceArn: "x" },
      secretArn: { secretArn: "y" },
      database: { database: "other" },
      engine: { engine: "mysql" },
      production: { production: true },
    };
    for (const change of Object.values(changes)) {
      expect(sameConfig({ ...base, ...change }, base)).toBe(false);
    }
  });
});
