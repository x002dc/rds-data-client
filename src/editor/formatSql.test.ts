import { describe, expect, it } from "vitest";
import { formatErrorText, formatSql } from "./formatSql";

describe("formatSql", () => {
  it("キーワードを大文字にし、句ごとに改行して 2 スペースで字下げする", () => {
    expect(formatSql("select id, name from users where id = 1", "mysql")).toBe(
      ["SELECT", "  id,", "  name", "FROM", "  users", "WHERE", "  id = 1"].join("\n"),
    );
  });

  it("エンジンごとの書き方を崩さない", () => {
    expect(formatSql("select `order` from t", "mysql")).toBe(["SELECT", "  `order`", "FROM", "  t"].join("\n"));
    expect(formatSql("select a::text from t", "postgresql")).toBe(["SELECT", "  a::text", "FROM", "  t"].join("\n"));
  });

  it("エンジンが分からないときも整形する", () => {
    expect(formatSql("select 1", "")).toBe(["SELECT", "  1"].join("\n"));
  });

  it("文字列とコメントの中身は変えない", () => {
    expect(formatSql("select 'from x' -- where y\nfrom t", "mysql")).toBe(
      ["SELECT", "  'from x' -- where y", "FROM", "  t"].join("\n"),
    );
  });

  it("読み取れない構文は例外にする", () => {
    expect(() => formatSql("select 'abc", "mysql")).toThrow();
  });
});

describe("formatErrorText", () => {
  const errorOf = (text: string, dialect: "mysql" | "postgresql" | "") => {
    try {
      formatSql(text, dialect);
    } catch (e) {
      return e;
    }
    throw new Error("整形できてしまった");
  };

  it("読み取れなかった位置を添える", () => {
    const text = formatErrorText(errorOf("select 1;\nselect 'abc", "mysql"), { dialect: "mysql", selected: false, hasTarget: true });
    expect(text.startsWith("SQL を整形できませんでした")).toBe(true);
    expect(text).toContain("（2 行目 8 文字目あたり）");
    expect(text).toContain("引用符");
  });

  it("選択範囲を整形したときは、範囲の中の位置だと分かるようにする", () => {
    expect(formatErrorText(errorOf("select 'abc", "mysql"), { dialect: "mysql", selected: true, hasTarget: true })).toContain("選択範囲の 1 行目");
  });

  it("実行先がないときは、実行先を選ぶよう案内する", () => {
    const text = formatErrorText(errorOf("select a::text from t", ""), { dialect: "", selected: false, hasTarget: false });
    expect(text).toContain("1 行目");
    expect(text).toContain("実行先を選ぶと");
  });

  it("実行先はあるが接続先のエンジンが未設定のときは、エンジンを設定するよう案内する", () => {
    const text = formatErrorText(errorOf("select a::text from t", ""), { dialect: "", selected: false, hasTarget: true });
    expect(text).toContain("DB エンジンを設定すると");
  });

  it("位置が分からないエラーでも案内する", () => {
    expect(formatErrorText(new Error("x"), { dialect: "mysql", selected: false, hasTarget: true })).toBe(
      "SQL を整形できませんでした。閉じていない引用符など、読み取れない書き方がないか確かめてください",
    );
  });
});
