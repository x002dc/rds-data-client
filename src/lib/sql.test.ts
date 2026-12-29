import { describe, expect, it } from "vitest";
import { dangerReason, isDdl, splitStatements, statementAt, tokenizeVariants, type Dialect } from "./sql";

const texts = (sql: string, dialect: Dialect = "postgresql") =>
  splitStatements(sql, dialect).map((r) => sql.slice(r.from, r.to));

describe("splitStatements", () => {
  it("セミコロンで文を分け、空の文とコメントだけの部分は含めない", () => {
    expect(texts("SELECT 1;\n\n-- メモ\nSELECT 2;\n-- 末尾のコメント")).toEqual(["SELECT 1", "SELECT 2"]);
    expect(texts("SELECT 1; -- コメント", "mysql")).toEqual(["SELECT 1"]);
  });

  it("文字列・識別子・コメントの中のセミコロンでは分けない", () => {
    expect(texts(`SELECT 'a;b', "c;d" /* ; */ -- ;\n;SELECT 2`)).toHaveLength(2);
    expect(texts("SELECT 'a;b', `e;f` # ;\n;SELECT 2", "mysql")).toHaveLength(2);
    expect(texts("SELECT 'it''s; ok'; SELECT 2")).toEqual(["SELECT 'it''s; ok'", "SELECT 2"]);
  });

  it("ドル引用符の中のセミコロンでは分けない（数字を含むタグも）", () => {
    const sql = "CREATE FUNCTION f() RETURNS int AS $fn1$ BEGIN; RETURN 1; END $fn1$ LANGUAGE plpgsql; SELECT $1";
    expect(texts(sql)).toEqual([
      "CREATE FUNCTION f() RETURNS int AS $fn1$ BEGIN; RETURN 1; END $fn1$ LANGUAGE plpgsql",
      "SELECT $1",
    ]);
  });

  it("バックスラッシュの扱いは方言に従う", () => {
    const sql = "SELECT 'C:\\'; DELETE FROM t;";
    expect(splitStatements(sql, "mysql")).toHaveLength(1);
    expect(splitStatements(sql, "postgresql")).toHaveLength(2);
    // PostgreSQL の E'...' はエスケープとして扱う
    expect(splitStatements("SELECT E'\\'; x'; SELECT 2", "postgresql")).toHaveLength(2);
  });

  it("ドル引用符のタグは長くてもよい", () => {
    const tag = `$${"t".repeat(80)}$`;
    const sql = `SELECT ${tag} x; DELETE FROM t; ${tag}; SELECT 2`;
    expect(texts(sql)).toEqual([`SELECT ${tag} x; DELETE FROM t; ${tag}`, "SELECT 2"]);
  });

  it("閉じていない文字列やコメントは、テキストの終わりまで続く", () => {
    for (const dialect of ["mysql", "postgresql"] as const) {
      expect(texts("SELECT 'abc; SELECT 2", dialect)).toEqual(["SELECT 'abc; SELECT 2"]);
      expect(texts("SELECT 1 /* ; SELECT 2", dialect)).toEqual(["SELECT 1"]);
    }
  });

  it("空のテキストには文がない", () => {
    expect(texts("", "mysql")).toEqual([]);
    expect(texts("", "postgresql")).toEqual([]);
    expect(statementAt("", 0, "postgresql")).toBeNull();
  });

  it("PostgreSQL のブロックコメントは入れ子にできる", () => {
    expect(texts("/* a /* b */ ; */ SELECT 1")).toEqual(["SELECT 1"]);
  });

  it("MySQL の -- は後ろに空白があるときだけコメント", () => {
    expect(texts("SELECT 1--1;\nSELECT 2", "mysql")).toEqual(["SELECT 1--1", "SELECT 2"]);
  });

  it("MySQL の実行されるコメントは文として残す", () => {
    expect(texts("/*!40101 SET NAMES utf8 */; SELECT 1", "mysql")).toEqual(["/*!40101 SET NAMES utf8 */", "SELECT 1"]);
    expect(texts("SELECT /*M! ; */ 1; SELECT 2", "mysql")).toEqual(["SELECT /*M! ; */ 1", "SELECT 2"]);
  });
});

describe("statementAt", () => {
  const sql = "SELECT 1;\nSELECT 2;";
  it("カーソルのある文を返す", () => {
    expect(statementAt(sql, 12, "postgresql")).toEqual({ from: 10, to: 18 });
  });
  it("文末のセミコロンの後ろでは直前の文を返す", () => {
    expect(statementAt(sql, 9, "postgresql")).toEqual({ from: 0, to: 8 });
  });
  it("文がなければ null", () => {
    expect(statementAt("  -- comment", 3, "postgresql")).toBeNull();
  });
  it("PostgreSQL で末尾がバックスラッシュの文字列があっても、後ろの文を切り出せる", () => {
    const doc = "SELECT 'C:\\temp\\';\nSELECT 2;\nSELECT 3;";
    const r = statementAt(doc, doc.length - 2, "postgresql")!;
    expect(doc.slice(r.from, r.to)).toBe("SELECT 3");
  });
});

describe("dangerReason", () => {
  const confirms = (sql: string, dialect: Dialect, production = false) =>
    dangerReason(sql, production, dialect) !== null;
  const both = (sql: string, production = false) => [
    confirms(sql, "mysql", production),
    confirms(sql, "postgresql", production),
  ];

  it("WHERE のある DELETE / UPDATE や SELECT は確認しない", () => {
    expect(both("DELETE FROM t WHERE id = 1")).toEqual([false, false]);
    expect(both("UPDATE t SET a = (SELECT b FROM u WHERE u.id = t.id) WHERE id = 1")).toEqual([false, false]);
    expect(both("SELECT * FROM t FOR UPDATE")).toEqual([false, false]);
    expect(confirms("INSERT INTO t VALUES (1) ON DUPLICATE KEY UPDATE a = 1", "mysql")).toBe(false);
    expect(confirms("INSERT INTO t VALUES (1) ON CONFLICT (id) DO UPDATE SET a = 1", "postgresql")).toBe(false);
    expect(both("CREATE TABLE c (p int REFERENCES p ON DELETE CASCADE ON UPDATE CASCADE)")).toEqual([false, false]);
    expect(both("GRANT SELECT, UPDATE, DELETE ON t TO app")).toEqual([false, false]);
    expect(both("EXPLAIN DELETE FROM t")).toEqual([false, false]);
    expect(confirms("EXPLAIN (VERBOSE) DELETE FROM t", "postgresql")).toBe(false);
    expect(both("UPDATE t SET path = 'C:\\temp' WHERE id = 1")).toEqual([false, false]);
    // 末尾がバックスラッシュの文字列は、DB の設定によっては閉じていない可能性があるため確認する（安全側）
    expect(both("UPDATE t SET path = 'C:\\temp\\' WHERE id = 1")).toEqual([true, true]);
  });

  it("文字列・コメント・ドル引用符の中の語は無視する", () => {
    expect(both("UPDATE t SET note = 'WHERE'")).toEqual([true, true]);
    expect(confirms("UPDATE t SET body = $$ WHERE $$", "postgresql")).toBe(true);
    expect(both("UPDATE t SET a = 1 -- WHERE id = 1")).toEqual([true, true]);
    expect(both("SELECT 'DROP TABLE t'")).toEqual([false, false]);
  });

  it("WHERE のない DELETE / UPDATE、DROP、TRUNCATE は確認する", () => {
    expect(both("delete from t")).toEqual([true, true]);
    expect(both("UPDATE t SET a = (SELECT b FROM u WHERE u.id = 1)")).toEqual([true, true]);
    expect(confirms("WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d", "postgresql")).toBe(true);
    expect(both("EXPLAIN ANALYZE DELETE FROM t")).toEqual([true, true]);
    expect(confirms("EXPLAIN (ANALYZE, BUFFERS) UPDATE t SET a = 1", "postgresql")).toBe(true);
    // PostgreSQL はオプション名を引用符付きの識別子でも書ける
    expect(confirms('EXPLAIN ("analyze") DELETE FROM t', "postgresql")).toBe(true);
    expect(confirms('EXPLAIN (U&"analyze") UPDATE t SET a = 1', "postgresql")).toBe(true);
    expect(confirms('EXPLAIN ("analyze") DELETE FROM t WHERE id = 1', "postgresql", true)).toBe(true);
    // 語以外を含むオプションは ANALYZE かどうか見分けられないので、確認する側に倒す
    expect(confirms("EXPLAIN (COSTS OFF, VERBOSE) DELETE FROM t", "postgresql")).toBe(true);
    expect(both("ALTER TABLE t DROP COLUMN c")).toEqual([true, true]);
    expect(both("DROP TABLE t")).toEqual([true, true]);
    expect(both("TRUNCATE t")).toEqual([true, true]);
  });

  it("方言の違いを使って WHERE を見せかけても確認する", () => {
    // PostgreSQL では '\' で文字列が閉じるので、WHERE は 2 つ目の文字列の中にある
    expect(confirms("UPDATE t SET a = '\\', b = ' WHERE x=1'", "postgresql")).toBe(true);
    // MySQL でも NO_BACKSLASH_ESCAPES なら同じ
    expect(confirms("UPDATE t SET a = '\\', b = ' WHERE x=1'", "mysql")).toBe(true);
    // PostgreSQL のコメントは入れ子になる
    expect(confirms("DELETE FROM t /* /* */ WHERE id=1 */", "postgresql")).toBe(true);
    // MySQL の # はコメント
    expect(confirms("DELETE FROM t # WHERE id = 1", "mysql")).toBe(true);
    // MySQL の "..." は文字列で、\ はエスケープ
    expect(confirms('UPDATE t SET a = "\\" WHERE id = 1 -- "', "mysql")).toBe(true);
    // MySQL の /*! ... */ は実行される
    expect(confirms("/*!DELETE FROM t*/", "mysql")).toBe(true);
    expect(confirms("/*!50000 DROP TABLE t */", "mysql")).toBe(true);
    // バージョン付きコメントは、サーバーが古ければ実行されない。WHERE を隠せないようにする
    expect(confirms("UPDATE t SET a = 1 /*!99999 WHERE id = 1 */", "mysql")).toBe(true);
    expect(confirms("UPDATE t SET a = 1 /*!80000 WHERE id = 1 */", "mysql")).toBe(true);
    // MariaDB の /*M! は MySQL ではただのコメント
    expect(confirms("UPDATE t SET a = 1 /*M! WHERE id = 1 */", "mysql")).toBe(true);
    expect(confirms("/*M! DROP TABLE t */ SELECT 1", "mysql")).toBe(false);
    // バージョンなしの /*! は常に実行されるので、WHERE があるとみなす
    expect(confirms("UPDATE t SET a = 1 /*! WHERE id = 1 */", "mysql")).toBe(false);
  });

  it("本番環境では、読み取りだけの文以外を確認する", () => {
    expect(both("SELECT 1", true)).toEqual([false, false]);
    expect(both("WITH x AS (SELECT 1) SELECT * FROM x", true)).toEqual([false, false]);
    expect(both("EXPLAIN SELECT 1", true)).toEqual([false, false]);
    expect(both("SELECT REPLACE(name, 'a', 'b') FROM t", true)).toEqual([false, false]);
    expect(both("INSERT INTO t VALUES (1)", true)).toEqual([true, true]);
    expect(both("REPLACE INTO t VALUES (1)", true)).toEqual([true, true]);
    expect(both("DELETE FROM t WHERE id = 1", true)).toEqual([true, true]);
    expect(both("SELECT * INTO backup FROM t", true)).toEqual([true, true]);
    expect(confirms("WITH d AS (DELETE FROM t WHERE id = 1 RETURNING *) SELECT * FROM d", "postgresql", true)).toBe(true);
    expect(both("EXPLAIN ANALYZE INSERT INTO t VALUES (1)", true)).toEqual([true, true]);
    expect(both("CREATE INDEX i ON t (a)", true)).toEqual([true, true]);
    // PostgreSQL で '\' を使って CTE の DELETE を文字列の中に見せかけても確認する
    const hidden = "WITH a AS (SELECT '\\' AS s), d AS (DELETE FROM t RETURNING 1) SELECT s FROM a, d WHERE s <> '\\'";
    expect(confirms(hidden, "postgresql", true)).toBe(true);
  });
});

describe("isDdl", () => {
  it("構造を変える文だけを DDL とみなす", () => {
    for (const sql of [
      "ALTER TABLE t ADD c int",
      "create index i on t (c)",
      "/* メモ */ DROP TABLE t",
      "-- メモ\nTRUNCATE t",
      "RENAME TABLE a TO b",
      "OPTIMIZE TABLE t",
    ]) {
      expect(isDdl(sql, "mysql"), sql).toBe(true);
    }
    expect(isDdl("REINDEX TABLE t", "postgresql")).toBe(true);
    for (const sql of [
      "SELECT 'ALTER TABLE t'",
      "SHOW CREATE TABLE t",
      "INSERT INTO t SELECT 1",
      "UPDATE t SET c = 1 WHERE id = 1",
      "EXPLAIN ANALYZE CREATE TABLE t AS SELECT 1",
      "",
    ]) {
      expect(isDdl(sql, "postgresql"), sql).toBe(false);
    }
  });

  it("MySQL のバージョン付きコメントは、実行される解釈でも判定する", () => {
    expect(isDdl("/*!80000 ALTER TABLE t ADD c int */", "mysql")).toBe(true);
  });
});

describe("tokenizeVariants", () => {
  it("括弧は内側の深さを持ち、text は引用符を含めて元のまま", () => {
    expect(tokenizeVariants("SELECT f(a, (b)) FROM `t` WHERE x = 'y' -- c", "mysql")[0].map((t) => [t.kind, t.text, t.depth])).toEqual([
      ["word", "SELECT", 0],
      ["word", "f", 0],
      ["open", "(", 1],
      ["word", "a", 1],
      ["other", ",", 1],
      ["open", "(", 2],
      ["word", "b", 2],
      ["close", ")", 2],
      ["close", ")", 1],
      ["word", "FROM", 0],
      ["other", "`t`", 0],
      ["word", "WHERE", 0],
      ["word", "x", 0],
      ["other", "=", 0],
      ["other", "'y'", 0],
    ]);
  });

  it("PostgreSQL の `\"...\"` は 1 つのトークン、語は大文字にした word を持つ", () => {
    expect(tokenizeVariants('select "A b"', "postgresql")[0].map((t) => [t.kind, t.word, t.text])).toEqual([
      ["word", "SELECT", "select"],
      ["other", null, '"A b"'],
    ]);
  });

  it("バックスラッシュの扱いが違う解釈も返す", () => {
    const texts = tokenizeVariants("SELECT 'a\\' x '", "postgresql").map((tokens) => tokens.map((t) => t.text));
    expect(texts).toEqual([
      ["SELECT", "'a\\'", "x", "'"],
      ["SELECT", "'a\\' x '"],
    ]);
  });
});
