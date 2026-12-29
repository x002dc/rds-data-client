import { afterEach, describe, expect, it } from "vitest";
import { language, languageOf, msg } from "./index";
import { en } from "./en";
import { ja } from "./ja";

afterEach(() => {
  language.value = "ja";
});

describe("languageOf", () => {
  it("日本語の OS なら日本語にする", () => {
    expect(languageOf("ja")).toBe("ja");
    expect(languageOf("ja-JP")).toBe("ja");
  });

  it("日本語でなければ英語にする", () => {
    expect(languageOf("en-US")).toBe("en");
    expect(languageOf("fr")).toBe("en");
    // ジャワ語（jav）など、ja で始まるほかの言語
    expect(languageOf("jav")).toBe("en");
    expect(languageOf(undefined)).toBe("en");
  });
});

describe("msg", () => {
  it("言語を切り替えると、文言も切り替わる", () => {
    expect(msg.value.common.close).toBe("閉じる");
    language.value = "en";
    expect(msg.value.common.close).toBe("Close");
  });
});

describe("英語の文言", () => {
  /** 文言をすべて取り出す（関数の文言は、件数の単複や、true / false、空の名前で変わるので、引数を変えて作る）。 */
  function texts(value: unknown, path: string): [string, string][] {
    if (typeof value === "string") return [[path, value]];
    if (typeof value === "function") {
      // keyMissing と clusterLabel は配列を受け取る
      const args = (v: unknown) => (/keyMissing$/.test(path) ? [["id"]] : /clusterLabel$/.test(path) ? ["c", ["x"]] : [v, v, v]);
      return [1, 2, true, false, ""].map((v) => [`${path}(${JSON.stringify(v)})`, String(value(...args(v)))]);
    }
    return Object.entries(value as object).flatMap(([key, v]) => texts(v, path ? `${path}.${key}` : key));
  }

  it("日本語が残っていない", () => {
    expect(texts(en, "").filter(([, text]) => /[ぁ-んァ-ヶ一-龠、。「」（）]/.test(text))).toEqual([]);
  });

  it("日本語にある文言は、英語にもある（空にしていない）", () => {
    const empty = texts(en, "").filter(([, text]) => text === "");
    expect(empty).toEqual([]);
    expect(texts(en, "").map(([path]) => path)).toEqual(texts(ja, "").map(([path]) => path));
  });

  it("件数に合わせて単数・複数を変える", () => {
    expect(en.result.copied(1)).toBe("Copied 1 row");
    expect(en.result.copied(2)).toBe("Copied 2 rows");
  });
});
