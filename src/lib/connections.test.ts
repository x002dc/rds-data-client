import { describe, expect, it } from "vitest";
import {
  ACTIVE_KEY,
  CONNECTIONS_KEY,
  LEGACY_KEY,
  connectionProblem,
  emptyConnection,
  loadSavedState,
} from "./connections";

const storage = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null });
let seq = 0;
const newId = () => `id${++seq}`;

describe("loadSavedState", () => {
  it("何も保存されていなければ空", () => {
    expect(loadSavedState(storage({}), newId)).toEqual({ connections: [], active: null });
  });

  it("以前の 1 つだけの形式を、名前を付けて引き継ぎ、そのデータベースを実行先にする", () => {
    const legacy = {
      profile: "stg",
      region: "us-east-1",
      resourceArn: "arn:aws:rds:us-east-1:1:cluster:app-db",
      secretArn: "arn:secret",
      database: "app",
      engine: "postgresql",
      production: true,
    };
    const { connections, active } = loadSavedState(storage({ [LEGACY_KEY]: JSON.stringify(legacy) }), () => "new");
    expect(connections).toEqual([
      {
        id: "new",
        name: "app-db",
        profile: "stg",
        region: "us-east-1",
        resourceArn: legacy.resourceArn,
        secretArn: "arn:secret",
        engine: "postgresql",
        production: true,
      },
    ]);
    expect(active).toEqual({ connectionId: "new", database: "app" });
  });

  it("以前の形式でも、ARN が空なら引き継がない", () => {
    const legacy = { profile: "", region: "ap-northeast-1", resourceArn: "", secretArn: "" };
    expect(loadSavedState(storage({ [LEGACY_KEY]: JSON.stringify(legacy) }), newId).connections).toEqual([]);
  });

  it("新しい形式があれば、以前の形式は読まない", () => {
    const items = {
      [CONNECTIONS_KEY]: JSON.stringify([{ ...emptyConnection("a"), name: "A" }]),
      [LEGACY_KEY]: JSON.stringify({ resourceArn: "arn:x", secretArn: "arn:y" }),
    };
    expect(loadSavedState(storage(items), newId).connections.map((c) => c.id)).toEqual(["a"]);
  });

  it("足りない項目や型の違う項目は初期値で補い、id のないものは捨てる", () => {
    const items = {
      [CONNECTIONS_KEY]: JSON.stringify([{ id: "a", name: 1, engine: "oracle", production: "yes" }, { name: "no id" }]),
    };
    expect(loadSavedState(storage(items), newId).connections).toEqual([emptyConnection("a")]);
  });

  it("同じ id が重なっていたら、最初のものだけを使う", () => {
    const items = {
      [CONNECTIONS_KEY]: JSON.stringify([
        { ...emptyConnection("a"), name: "A" },
        { ...emptyConnection("a"), name: "A2" },
        { ...emptyConnection("b"), name: "B" },
      ]),
    };
    expect(loadSavedState(storage(items), newId).connections.map((c) => c.name)).toEqual(["A", "B"]);
  });

  it("プロファイル名の前後の空白を除く（入力欄と同じにそろえる）", () => {
    const items = { [CONNECTIONS_KEY]: JSON.stringify([{ ...emptyConnection("a"), profile: " dev " }]) };
    expect(loadSavedState(storage(items), newId).connections[0].profile).toBe("dev");
  });

  it("壊れた JSON は無視する", () => {
    expect(loadSavedState(storage({ [CONNECTIONS_KEY]: "{" }), newId)).toEqual({ connections: [], active: null });
  });

  it("実行先は、保存されている接続先を指しているときだけ使う", () => {
    const connections = JSON.stringify([emptyConnection("a")]);
    const ok = storage({ [CONNECTIONS_KEY]: connections, [ACTIVE_KEY]: JSON.stringify({ connectionId: "a", database: "app" }) });
    expect(loadSavedState(ok, newId).active).toEqual({ connectionId: "a", database: "app" });
    const gone = storage({ [CONNECTIONS_KEY]: connections, [ACTIVE_KEY]: JSON.stringify({ connectionId: "b", database: "" }) });
    expect(loadSavedState(gone, newId).active).toBeNull();
  });
});

describe("connectionProblem", () => {
  const ok = { ...emptyConnection("a"), name: "A", resourceArn: "r", secretArn: "s", engine: "mysql" as const };

  it("必要な項目がそろっていれば保存できる", () => {
    expect(connectionProblem(ok)).toBe("");
  });

  it("名前・ARN・エンジンのどれかがなければ、その理由を返す", () => {
    expect(connectionProblem({ ...ok, name: " " })).toContain("名前");
    expect(connectionProblem({ ...ok, resourceArn: "" })).toContain("クラスター");
    expect(connectionProblem({ ...ok, secretArn: "" })).toContain("シークレット");
    expect(connectionProblem({ ...ok, engine: "" })).toContain("DB エンジン");
  });
});
