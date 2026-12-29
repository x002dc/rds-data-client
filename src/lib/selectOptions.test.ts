import { describe, expect, it } from "vitest";
import { filterOptions } from "./selectOptions";

const options = [
  { value: "1", label: "app-stg（aurora-mysql）" },
  { value: "2", label: "app-prd（aurora-mysql）" },
  { value: "3", label: "report（長い説…", title: "report（長い説明の終わりに Billing）" },
];
const values = (query: string) => filterOptions(options, query).map((o) => o.value);

describe("filterOptions", () => {
  it("空白で区切った語をすべて含むものだけを、元の順番で残す", () => {
    expect(values("  ")).toEqual(["1", "2", "3"]);
    expect(values("APP")).toEqual(["1", "2"]);
    expect(values("mysql prd")).toEqual(["2"]);
    expect(values("ない")).toEqual([]);
  });

  it("切り詰めた選択肢は、全文から探す", () => {
    expect(values("billing")).toEqual(["3"]);
  });
});
