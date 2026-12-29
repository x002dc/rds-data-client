import { describe, expect, it } from "vitest";
import type { CommandError } from "./api";
import { emptyConnection, type SavedConnection } from "./connections";
import {
  belongsTo,
  buildRows,
  folderKey,
  ensureLoaded,
  forget,
  schemaKey,
  tableKey,
  toggle,
  type Branch,
  type Row,
  type TreeState,
} from "./tree";

const conn = (id: string, engine: SavedConnection["engine"]): SavedConnection => ({
  ...emptyConnection(id),
  name: id,
  engine,
});

const ok = <T>(value: T, expanded = true): Branch<T> => ({ expanded, load: { status: "ok", value }, token: {} });

const emptyState = (): TreeState => ({ databases: {}, tables: {}, openSchemas: {}, openFolders: {}, columns: {} });

/** 行を「字下げ + 種類:名前」の文字列にして比べやすくする。 */
function describeRows(rows: Row[]): string[] {
  return rows.map((r) => {
    const indent = "  ".repeat(r.level);
    switch (r.kind) {
      case "connection":
        return `${indent}conn:${r.c.id}`;
      case "database":
        return `${indent}db:${r.database}`;
      case "schema":
        return `${indent}schema:${r.schema}`;
      case "folder":
        return `${indent}folder:${r.folder}(${r.count})`;
      case "table":
        return `${indent}table:${r.table.name}`;
      case "routine":
        return `${indent}routine:${r.routine.name}`;
      case "error":
        return `${indent}error:${r.error.message}`;
      case "status":
        return `${indent}status:${r.text}`;
    }
  });
}

describe("belongsTo", () => {
  it("その接続先のキーだけを見分ける（id が前方一致する別の接続先は含めない）", () => {
    expect(belongsTo(tableKey("a", "app"), "a")).toBe(true);
    expect(belongsTo(schemaKey("a", "app", "public"), "a")).toBe(true);
    expect(belongsTo(tableKey("ab", "app"), "a")).toBe(false);
    expect(belongsTo(tableKey("b", "a"), "a")).toBe(false);
  });
});

describe("buildRows", () => {
  it("閉じている接続先は 1 行だけ", () => {
    const state = emptyState();
    state.databases.a = ok(["app"], false);
    expect(describeRows(buildRows([conn("a", "mysql")], state, false))).toEqual(["conn:a"]);
  });

  it("MySQL はスキーマの行を出さず、種類のフォルダーをデータベースの直下に並べる", () => {
    const state = emptyState();
    state.databases.a = ok(["app", "mysql"]);
    state.tables[tableKey("a", "app")] = ok([
      { schema: "", tables: [{ schema: "", name: "users", view: false }], routines: [] },
    ]);
    expect(describeRows(buildRows([conn("a", "mysql")], state, false))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:tables(1)",
      "      table:users",
    ]);
  });

  it("PostgreSQL は開いているスキーマの下にだけテーブルを並べる", () => {
    const state = emptyState();
    state.databases.a = ok(["app"]);
    state.tables[tableKey("a", "app")] = ok([
      { schema: "audit", tables: [{ schema: "audit", name: "logs", view: false }], routines: [] },
      { schema: "public", tables: [{ schema: "public", name: "users", view: false }], routines: [] },
    ]);
    state.openSchemas[schemaKey("a", "app", "public")] = true;
    expect(describeRows(buildRows([conn("a", "postgresql")], state, false))).toEqual([
      "conn:a",
      "  db:app",
      "    schema:audit",
      "    schema:public",
      "      folder:tables(1)",
      "        table:users",
    ]);
  });

  it("システムのデータベースは、表示する設定のときだけ出す", () => {
    const state = emptyState();
    state.databases.a = ok(["app", "information_schema"]);
    const c = [conn("a", "mysql")];
    expect(describeRows(buildRows(c, state, false))).toEqual(["conn:a", "  db:app"]);
    expect(describeRows(buildRows(c, state, true))).toEqual(["conn:a", "  db:app", "  db:information_schema"]);
  });

  it("システムのデータベースしかなく隠しているときは、そのことを表示する", () => {
    const state = emptyState();
    state.databases.a = ok(["template0", "template1"]);
    const rows = describeRows(buildRows([conn("a", "postgresql")], state, false));
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatch(/^ {2}status:表示するデータベースがありません/);
  });

  it("取得中・失敗・空のときは、その状態の行を出す", () => {
    const state = emptyState();
    state.databases.a = { expanded: true, load: { status: "loading" }, token: {} };
    state.databases.b = {
      expanded: true,
      load: { status: "error", error: { kind: "other", code: null, message: "失敗", hint: null } },
      token: {},
    };
    state.databases.c = ok(["app"]);
    state.tables[tableKey("c", "app")] = ok([]);
    const rows = buildRows([conn("a", "mysql"), conn("b", "mysql"), conn("c", "mysql")], state, false);
    expect(describeRows(rows)).toEqual([
      "conn:a",
      "  status:読み込み中…",
      "conn:b",
      "  error:失敗",
      "conn:c",
      "  db:app",
      "    status:テーブル・ビュー・関数がありません",
    ]);
  });

  it("行のキーは重ならない", () => {
    const state = emptyState();
    state.databases.a = ok(["app", "other"]);
    state.tables[tableKey("a", "app")] = ok([
      { schema: "public", tables: [{ schema: "public", name: "t", view: false }], routines: [] },
    ]);
    state.tables[tableKey("a", "other")] = { expanded: true, load: { status: "loading" }, token: {} };
    state.openSchemas[schemaKey("a", "app", "public")] = true;
    const keys = buildRows([conn("a", "postgresql")], state, false).map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("buildRows の種類のフォルダー", () => {
  const table = (name: string, view = false) => ({ schema: "", name, view });
  const routine = (name: string, kind: "function" | "procedure") => ({ schema: "", name, kind, args: "" });
  function sample() {
    const state = emptyState();
    state.databases.a = ok(["app"]);
    state.tables[tableKey("a", "app")] = ok([
      {
        schema: "",
        tables: [table("users"), table("v_users", true)],
        routines: [routine("calc", "function"), routine("cleanup", "procedure")],
      },
    ]);
    return state;
  }

  it("テーブルのフォルダーだけを開いておき、ほかのフォルダーは件数を付けて閉じておく", () => {
    expect(describeRows(buildRows([conn("a", "mysql")], sample(), false))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:tables(1)",
      "      table:users",
      "    folder:views(1)",
      "    folder:functions(1)",
      "    folder:procedures(1)",
    ]);
  });

  it("開いたフォルダーの中身を並べ、閉じたフォルダーの中身は出さない", () => {
    const state = sample();
    state.openFolders[folderKey("a", "app", "", "tables")] = false;
    state.openFolders[folderKey("a", "app", "", "views")] = true;
    state.openFolders[folderKey("a", "app", "", "functions")] = true;
    state.openFolders[folderKey("a", "app", "", "procedures")] = true;
    expect(describeRows(buildRows([conn("a", "mysql")], state, false))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:tables(1)",
      "    folder:views(1)",
      "      table:v_users",
      "    folder:functions(1)",
      "      routine:calc",
      "    folder:procedures(1)",
      "      routine:cleanup",
    ]);
  });

  it("空のフォルダーは出さない", () => {
    const state = emptyState();
    state.databases.a = ok(["app"]);
    state.tables[tableKey("a", "app")] = ok([{ schema: "", tables: [], routines: [routine("calc", "function")] }]);
    expect(describeRows(buildRows([conn("a", "mysql")], state, false))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:functions(1)",
    ]);
  });

  it("絞り込みでは開いているフォルダーの中だけを探し、一致したもののあるフォルダーを残す", () => {
    const state = sample();
    state.openFolders[folderKey("a", "app", "", "functions")] = true;
    expect(describeRows(buildRows([conn("a", "mysql")], state, false, "c"))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:functions(1)",
      "      routine:calc",
    ]);
  });

  it("関数とテーブルで同じ名前でも、行のキーは重ならない", () => {
    const state = emptyState();
    state.databases.a = ok(["app"]);
    state.tables[tableKey("a", "app")] = ok([{ schema: "", tables: [table("x")], routines: [routine("x", "function")] }]);
    state.openFolders[folderKey("a", "app", "", "functions")] = true;
    const keys = buildRows([conn("a", "mysql")], state, false).map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("buildRows の絞り込み", () => {
  const table = (name: string, schema = "") => ({ schema, name, view: false });
  /** 接続先 a（MySQL、app と shop を開いている）と b（閉じている）。 */
  function sample() {
    const state = emptyState();
    state.databases.a = ok(["app", "shop", "logs"]);
    state.tables[tableKey("a", "app")] = ok([{ schema: "", tables: [table("users"), table("orders")], routines: [] }]);
    state.tables[tableKey("a", "shop")] = ok([{ schema: "", tables: [table("items"), table("user_items")], routines: [] }]);
    state.tables[tableKey("a", "logs")] = ok([{ schema: "", tables: [table("user_logs")], routines: [] }], false);
    state.databases.b = ok(["app"], false);
    return { state, conns: [conn("a", "mysql"), conn("b", "mysql")] };
  }

  it("空白だけなら絞り込まない", () => {
    const { state, conns } = sample();
    expect(buildRows(conns, state, false, "  ")).toEqual(buildRows(conns, state, false));
  });

  it("テーブル名は部分一致・大文字小文字を区別せず、一致したテーブルとその親だけを出す（閉じているデータベースの中は探さない）", () => {
    const { state, conns } = sample();
    expect(describeRows(buildRows(conns, state, false, "USER"))).toEqual([
      "conn:a",
      "  db:app",
      "    folder:tables(2)",
      "      table:users",
      "  db:shop",
      "    folder:tables(2)",
      "      table:user_items",
    ]);
  });

  it("データベース名が一致したら、その中身は絞り込まずに出す", () => {
    const { state, conns } = sample();
    expect(describeRows(buildRows(conns, state, false, "shop"))).toEqual([
      "conn:a",
      "  db:shop",
      "    folder:tables(2)",
      "      table:items",
      "      table:user_items",
    ]);
  });

  it("閉じているデータベースも、名前が一致すれば出す", () => {
    const { state, conns } = sample();
    expect(describeRows(buildRows(conns, state, false, "log"))).toEqual(["conn:a", "  db:logs"]);
  });

  it("接続先の名前が一致したら、その中身は絞り込まずに出す（閉じていてもその行を出す）", () => {
    const { state, conns } = sample();
    expect(describeRows(buildRows(conns, state, false, "b"))).toEqual(["conn:b"]);
    expect(describeRows(buildRows(conns, state, false, "a"))).toEqual(describeRows(buildRows(conns.slice(0, 1), state, false)));
  });

  it("PostgreSQL は開いているスキーマの中だけを探し、一致したテーブルのあるスキーマを残す", () => {
    const state = emptyState();
    state.databases.a = ok(["app"]);
    state.tables[tableKey("a", "app")] = ok([
      { schema: "audit", tables: [table("users_audit", "audit")], routines: [] },
      { schema: "public", tables: [table("users", "public"), table("orders", "public")], routines: [] },
      { schema: "sales", tables: [table("customers", "sales")], routines: [] },
    ]);
    state.openSchemas[schemaKey("a", "app", "public")] = true;
    state.openSchemas[schemaKey("a", "app", "sales")] = true;
    expect(describeRows(buildRows([conn("a", "postgresql")], state, false, "users"))).toEqual([
      "conn:a",
      "  db:app",
      "    schema:public",
      "      folder:tables(2)",
      "        table:users",
    ]);
  });

  it("一致しない親の下の読み込み中・エラーは出さない", () => {
    const state = emptyState();
    state.databases.a = { expanded: true, load: { status: "loading" }, token: {} };
    state.databases.b = ok(["app"]);
    state.tables[tableKey("b", "app")] = {
      expanded: true,
      load: { status: "error", error: { kind: "other", code: null, message: "失敗", hint: null } },
      token: {},
    };
    const rows = describeRows(buildRows([conn("a", "mysql"), conn("b", "mysql")], state, false, "app"));
    expect(rows).toEqual(["conn:b", "  db:app", "    error:失敗"]);
  });

  it("隠しているシステムのデータベースは、名前が一致しても出さない", () => {
    const state = emptyState();
    state.databases.a = ok(["app", "information_schema"]);
    expect(describeRows(buildRows([conn("a", "mysql")], state, false, "schema"))).toEqual([
      "status:一致するものがありません（開いている部分だけを探します）",
    ]);
  });
});

describe("toggle", () => {
  /** 外から結果を返せる取得。 */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it("初めて開くと取得し、閉じて開いても取り直さない", async () => {
    const store: Record<string, Branch<string[]>> = {};
    let calls = 0;
    const fetch = async () => {
      calls++;
      return ["app"];
    };
    await toggle(store, "a", fetch);
    expect(store.a).toMatchObject({ expanded: true, load: { status: "ok", value: ["app"] } });
    await toggle(store, "a", fetch);
    expect(store.a.expanded).toBe(false);
    await toggle(store, "a", fetch);
    expect(store.a.expanded).toBe(true);
    expect(calls).toBe(1);
  });

  it("取得中に閉じて開いても結果が入り、閉じたままなら閉じたままにする", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const d = deferred<string[]>();
    const pending = toggle(store, "a", () => d.promise);
    void toggle(store, "a", () => d.promise); // 閉じる
    d.resolve(["app"]);
    await pending;
    expect(store.a).toMatchObject({ expanded: false, load: { status: "ok", value: ["app"] } });
  });

  it("取得中に捨てたノードには結果を入れない", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const d = deferred<string[]>();
    const pending = toggle(store, "a", () => d.promise);
    delete store.a;
    d.resolve(["app"]);
    await pending;
    expect(store.a).toBeUndefined();
  });

  it("取得中に捨てて開き直したら、古い結果は使わない", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const old = deferred<string[]>();
    const first = toggle(store, "a", () => old.promise);
    delete store.a;
    const second = toggle(store, "a", async () => ["new"]);
    await second;
    old.resolve(["old"]);
    await first;
    expect(store.a).toMatchObject({ load: { status: "ok", value: ["new"] } });
  });

  it("失敗したら表示し、閉じて開き直すと取り直す", async () => {
    const store: Record<string, Branch<string[]>> = {};
    await toggle(store, "a", () => Promise.reject({ kind: "other", message: "失敗", hint: null }));
    expect(store.a).toMatchObject({ expanded: true, load: { status: "error", error: { message: "失敗" } } });
    await toggle(store, "a", async () => ["x"]); // 閉じる
    expect(store.a.expanded).toBe(false);
    await toggle(store, "a", async () => ["app"]);
    expect(store.a).toMatchObject({ expanded: true, load: { status: "ok", value: ["app"] } });
  });

  it("失敗したら、エラーを渡して onError を呼ぶ。成功したときは呼ばない", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const errors: CommandError[] = [];
    await toggle(store, "a", async () => ["app"], (e) => errors.push(e));
    await toggle(store, "b", () => Promise.reject({ kind: "other", message: "失敗", hint: null }), (e) => errors.push(e));
    expect(errors).toEqual([expect.objectContaining({ message: "失敗" })]);
  });

  it("取得中に捨てたノードの失敗では、onError を呼ばない（結果を使わないので）", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const d = deferred<string[]>();
    const errors: CommandError[] = [];
    const pending = toggle(store, "a", () => d.promise, (e) => errors.push(e));
    delete store.a;
    d.reject({ kind: "other", message: "失敗", hint: null });
    await pending;
    expect(errors).toEqual([]);
  });
});

describe("ensureLoaded", () => {
  it("閉じたまま取得し、あとで開くとその一覧を使う", async () => {
    const store: Record<string, Branch<string[]>> = {};
    await ensureLoaded(store, "a", async () => ["app"]);
    expect(store.a).toMatchObject({ expanded: false, load: { status: "ok", value: ["app"] } });
    let fetched = false;
    await toggle(store, "a", async () => {
      fetched = true;
      return [];
    });
    expect(fetched).toBe(false);
    expect(store.a).toMatchObject({ expanded: true, load: { status: "ok", value: ["app"] } });
  });

  it("取得済みなら取り直さず、失敗していたら開閉はそのままで取り直す", async () => {
    const store: Record<string, Branch<string[]>> = {};
    await toggle(store, "a", () => Promise.reject({ kind: "other", message: "失敗", hint: null }));
    await ensureLoaded(store, "a", async () => ["app"]);
    expect(store.a).toMatchObject({ expanded: true, load: { status: "ok", value: ["app"] } });
    await ensureLoaded(store, "a", async () => ["other"]);
    expect(store.a.load).toMatchObject({ value: ["app"] });
  });

  it("失敗したら onError を呼ぶ", async () => {
    const store: Record<string, Branch<string[]>> = {};
    const errors: CommandError[] = [];
    await ensureLoaded(store, "a", () => Promise.reject({ kind: "other", message: "失敗", hint: null }), (e) => errors.push(e));
    expect(errors).toEqual([expect.objectContaining({ message: "失敗" })]);
  });
});

describe("ensureLoaded（取得中）", () => {
  it("取得中なら、もう一度呼んでも取得しない", async () => {
    const store: Record<string, Branch<string[]>> = {};
    void ensureLoaded(store, "a", () => new Promise<string[]>(() => {})); // 終わらない取得
    let fetched = false;
    await ensureLoaded(store, "a", async () => {
      fetched = true;
      return ["app"];
    });
    expect(fetched).toBe(false);
    expect(store.a.load.status).toBe("loading");
  });
});

describe("forget", () => {
  it("その接続先のノードだけを捨てる", () => {
    const branch: Branch<never[]> = { expanded: true, load: { status: "ok", value: [] }, token: {} };
    const state: TreeState = {
      databases: { a: branch, b: branch },
      tables: { [tableKey("a", "x")]: branch, [tableKey("b", "x")]: branch },
      openSchemas: { [schemaKey("a", "x", "s")]: true, [schemaKey("b", "x", "s")]: true },
      openFolders: { [folderKey("a", "x", "s", "views")]: true, [folderKey("b", "x", "s", "views")]: true },
      columns: { [tableKey("a", "x")]: branch, [tableKey("b", "x")]: branch },
    };
    forget(state, "a");
    expect(Object.keys(state.databases)).toEqual(["b"]);
    expect(Object.keys(state.tables)).toEqual([tableKey("b", "x")]);
    expect(Object.keys(state.openSchemas)).toEqual([schemaKey("b", "x", "s")]);
    expect(Object.keys(state.openFolders)).toEqual([folderKey("b", "x", "s", "views")]);
    expect(Object.keys(state.columns)).toEqual([tableKey("b", "x")]);
  });
});
