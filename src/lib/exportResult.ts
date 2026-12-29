/**
 * 実行結果をファイルに書き出す形式（CSV / JSON）にする。画面のページに関係なく、取得した全行を出す。
 */

import type { CellValue, CommandError, QueryResult } from "./api";

/** 保存の形式。Rust の `export::ExportFormat`（src-tauri/src/export.rs）と値をそろえる。 */
export type ExportFormat = "csv" | "json";

/** 保存した結果。保存したパスか、失敗したときのエラーのどちらか。 */
export type SaveNotice = { path: string; error: null } | { path: null; error: CommandError };

/**
 * CSV やタブ区切りの 1 つの値。NULL は空にし、配列は JSON の書き方にする。
 * `special` の文字を含む値は、ダブルクォートで囲み、中のダブルクォートは重ねる。
 */
function delimitedValue(value: CellValue, special: RegExp): string {
  const text = value === null ? "" : Array.isArray(value) ? JSON.stringify(value) : String(value);
  return special.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV の 1 つの値。カンマ・ダブルクォート・改行を含む値は囲む（RFC 4180）。 */
const csvValue = (value: CellValue) => delimitedValue(value, /[",\r\n]/);

/** Excel などの表計算ソフトが、数式として読む先頭の文字（OWASP の CSV Injection の対策に合わせる）。 */
const FORMULA_START = /^[=+\-@\t\r]/;
/**
 * 数値の書き方。DECIMAL や大きな整数は文字列で届くが、数式としては動かないので、そのまま出す。
 * 浮動小数点数の無限大も文字列（Rust の `f64::to_string` の `-inf`）で届くので含める。
 */
const NUMBER_TEXT = /^([+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?|-inf)$/;

/**
 * 表計算ソフトで開いたときに数式として動かないよう、数式として読まれる文字列の先頭に `'` を付ける。
 * 文字列でない値（数値・真偽値・NULL・配列）と、数値の書き方の文字列はそのまま返す。
 */
export function guardFormula(value: CellValue): CellValue {
  return typeof value === "string" && FORMULA_START.test(value) && !NUMBER_TEXT.test(value) ? `'${value}` : value;
}

/**
 * CSV にする。1 行目は列名。改行は CRLF。
 * Excel で開いても文字化けしないよう、先頭に BOM を付けた UTF-8 で書く（BOM は `\uFEFF` で表す）。
 * `guardFormulas` が true なら、列名も含めて数式として読まれる値に `'` を付ける（`guardFormula`）。
 */
export function toCsv(result: QueryResult, guardFormulas: boolean): string {
  const cell = guardFormulas ? (value: CellValue) => csvValue(guardFormula(value)) : csvValue;
  const lines = [result.columns, ...result.rows].map((row) => row.map(cell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * JSON のキーにする列名。同じ名前の列（`SELECT a.id, b.id` など）があれば、2 つ目から `_2`、`_3` … を付けて区別する。
 */
export function uniqueKeys(columns: string[]): string[] {
  const used = new Set<string>();
  return columns.map((name) => {
    let key = name;
    for (let n = 2; used.has(key); n++) key = `${name}_${n}`;
    used.add(key);
    return key;
  });
}

/** JSON にする。1 行を、列名をキーにしたオブジェクトにした配列。値の型（数値・真偽値・NULL）はそのまま残す。 */
export function toJson(result: QueryResult): string {
  const keys = uniqueKeys(result.columns);
  const rows = result.rows.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? null])));
  return `${JSON.stringify(rows, null, 2)}\n`;
}

/**
 * 行をタブ区切りのテキストにする（クリップボードにコピーして、Excel などに貼り付けるため）。列名の行は付けない。
 * NULL は空にし、配列は JSON の書き方にする。タブ・改行・ダブルクォートを含む値は、Excel が 1 つのセルとして読めるよう
 * ダブルクォートで囲み、中のダブルクォートは重ねる。行の区切りは CRLF。
 */
export function toTsv(rows: CellValue[][]): string {
  return rows.map((row) => row.map((v) => delimitedValue(v, /["\t\r\n]/)).join("\t")).join("\r\n");
}

/** 形式ごとの書き出し。`guardFormulas` は CSV のときだけ使う（`toCsv`）。 */
export function formatResult(result: QueryResult, format: ExportFormat, guardFormulas: boolean): string {
  return format === "csv" ? toCsv(result, guardFormulas) : toJson(result);
}

/** 保存のダイアログに最初に入れるファイル名。ファイル名に使えない文字は `_` にする。 */
export function exportFileName(title: string, format: ExportFormat): string {
  const base = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "result";
  return `${base}.${format}`;
}
