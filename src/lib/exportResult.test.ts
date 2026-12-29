import { describe, expect, it } from "vitest";
import type { QueryResult } from "./api";
import { exportFileName, guardFormula, toCsv, toJson, toTsv, uniqueKeys } from "./exportResult";

const result = (columns: string[], rows: QueryResult["rows"]): QueryResult => ({
  columns,
  rows,
  numberOfRecordsUpdated: 0,
  elapsedMs: 0,
});

describe("toCsv", () => {
  it("BOM を付け、1 行目を列名にし、CRLF で区切る", () => {
    expect(toCsv(result(["id", "name"], [[1, "太郎"]]), false)).toBe("\uFEFFid,name\r\n1,太郎\r\n");
  });

  it("カンマ・ダブルクォート・改行を含む値は、ダブルクォートで囲み、中のダブルクォートは重ねる", () => {
    const csv = toCsv(result(["a", "b", "c"], [['x,"y"', "1\n2", "plain"]]), false);
    expect(csv).toBe('\uFEFFa,b,c\r\n"x,""y""","1\n2",plain\r\n');
  });

  it("NULL は空にし、真偽値は true / false にする", () => {
    expect(toCsv(result(["a", "b"], [[null, true]]), false)).toBe("\uFEFFa,b\r\n,true\r\n");
  });

  it("配列は JSON の書き方にする（カンマを含むので囲む）", () => {
    expect(toCsv(result(["a"], [[[1, "z"]]]), false)).toBe('\uFEFFa\r\n"[1,""z""]"\r\n');
  });

  it("行がなくても列名の行は出す", () => {
    expect(toCsv(result(["id"], []), false)).toBe("\uFEFFid\r\n");
  });

  it("数式の対策をするときは、列名も含めて、数式として読まれる文字列の先頭に ' を付ける", () => {
    const csv = toCsv(result(["=total", "b"], [["=1+1", "-2+3"]]), true);
    expect(csv).toBe("\uFEFF'=total,b\r\n'=1+1,'-2+3\r\n");
  });

  it("数式の対策をしないときは、そのまま出す", () => {
    expect(toCsv(result(["a"], [["=1+1"]]), false)).toBe("\uFEFFa\r\n=1+1\r\n");
  });
});

describe("guardFormula", () => {
  it("=、+、-、@、タブ、CR で始まる文字列の先頭に ' を付ける", () => {
    for (const v of ["=SUM(A1)", "+cmd", "-cmd", "@SUM(A1)", "\t=1", "\r=1", "-1+1", "-"]) {
      expect(guardFormula(v)).toBe(`'${v}`);
    }
  });

  it("数値の書き方の文字列（DECIMAL や大きな整数、浮動小数点数の負の無限大）は、数式として動かないのでそのまま", () => {
    for (const v of ["-1", "+1", "-1.50", "-.5", "-1e10", "-9007199254740993", "-inf"]) {
      expect(guardFormula(v)).toBe(v);
    }
  });

  it("ほかの文字で始まる文字列と、文字列でない値はそのまま", () => {
    for (const v of ["a=1", " =1", "", -1, true, null, ["=1"]]) {
      expect(guardFormula(v)).toEqual(v);
    }
  });
});

describe("uniqueKeys", () => {
  it("同じ名前の列には 2 つ目から番号を付ける（すでにある名前とも重ならないようにする）", () => {
    expect(uniqueKeys(["id", "id", "id_2", "id"])).toEqual(["id", "id_2", "id_2_2", "id_3"]);
  });
});

describe("toJson", () => {
  it("列名をキーにしたオブジェクトの配列にし、値の型はそのまま残す", () => {
    const json = toJson(result(["id", "name", "ok", "tags"], [[1, null, false, ["a"]]]));
    expect(JSON.parse(json)).toEqual([{ id: 1, name: null, ok: false, tags: ["a"] }]);
  });

  it("同じ名前の列も値を失わない", () => {
    expect(JSON.parse(toJson(result(["id", "id"], [[1, 2]])))).toEqual([{ id: 1, id_2: 2 }]);
  });
});

describe("exportFileName", () => {
  it("ファイル名に使えない文字を _ にし、拡張子を付ける", () => {
    expect(exportFileName('users/"本番"', "csv")).toBe("users__本番_.csv");
  });

  it("タブの名前が空白だけなら result にする", () => {
    expect(exportFileName("  ", "json")).toBe("result.json");
  });
});

describe("toTsv", () => {
  it("タブ区切りにし、NULL は空、配列は JSON にする。列名の行は付けない", () => {
    expect(
      toTsv([
        [1, "a", null],
        [2.5, true, [1, null]],
      ]),
    ).toBe("1\ta\t\r\n2.5\ttrue\t[1,null]");
  });

  it("タブ・改行・ダブルクォートを含む値はダブルクォートで囲む", () => {
    expect(toTsv([["a\tb", "c\nd", 'say "hi"', "e,f"]])).toBe('"a\tb"\t"c\nd"\t"say ""hi"""\te,f');
  });
});
