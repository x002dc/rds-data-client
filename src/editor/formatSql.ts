import { formatDialect, mysql, postgresql, sql } from "sql-formatter";
import { msg } from "@/lib/i18n";
import type { Dialect } from "@/lib/sql";

/**
 * SQL を整形する（キーワードは大文字、字下げは 2 スペース）。
 * 実行先のエンジンが分からないときは、標準 SQL として整形する。
 * 読み取れない構文があるときは例外を投げる。
 */
export function formatSql(text: string, dialect: Dialect | ""): string {
  return formatDialect(text, {
    dialect: dialect === "mysql" ? mysql : dialect === "postgresql" ? postgresql : sql,
    keywordCase: "upper",
    tabWidth: 2,
  });
}

/**
 * 整形できなかったときの案内。sql-formatter のエラーから、読み取れなかった位置（行と列）を取り出して添える。
 * - selected: 選択範囲を整形した（位置はその範囲の中で数える）
 * - hasTarget: 実行先を選んでいる（エンジンが分からないのが、実行先がないためか、接続先の設定がないためか）
 */
export function formatErrorText(
  error: unknown,
  { dialect, selected, hasTarget }: { dialect: Dialect | ""; selected: boolean; hasTarget: boolean },
): string {
  const { format, common } = msg.value;
  const at = /line (\d+) column (\d+)/.exec(error instanceof Error ? error.message : "");
  const what = at ? format.failedAt(at[1], at[2], selected) : format.failed;
  const hint = dialect !== "" ? format.hintSyntax : hasTarget ? format.hintEngine : format.hintTarget;
  return `${what}${common.sentenceGap}${hint}`;
}
