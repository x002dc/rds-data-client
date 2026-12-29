import { classifyCommitError, type CommandError, type QueryResult } from "./api";
import { msg } from "./i18n";

/**
 * SQL の実行履歴。実行ボタン（Ctrl+Enter）で実行した文を、成功・失敗にかかわらず端末（localStorage）に残す。
 * 結果の中身とエラーのメッセージ（DB の値や ARN が入ることがある）は残さず、行数・所要時間・失敗したことだけを残す。
 */

export const HISTORY_KEY = "rds-data-client.history";

/** 残す件数。超えたら古いものから消す。 */
export const HISTORY_LIMIT = 200;

/**
 * 1 件に残す SQL の長さの上限（文字数）。超えた分は残さない。
 * 大きな INSERT などで端末の保存領域（数 MB）を使い切ると、タブの保存もできなくなるため。
 */
export const HISTORY_SQL_LIMIT = 20000;

/**
 * 履歴全体に残す SQL の合計の長さの上限（文字数）。超えたら件数の上限の前でも古いものから消す。
 * 端末の保存領域は接続先やタブの保存と共有なので、履歴だけで使い切らないようにする。
 */
export const HISTORY_TOTAL_SQL_LIMIT = 1_000_000;

export interface HistoryEntry {
  id: string;
  /** 実行した日時（ISO 8601）。 */
  at: string;
  sql: string;
  /** SQL が長すぎて、先頭だけを残した。エディタには入れられない。 */
  truncated: boolean;
  /** 実行したときの実行先。接続先を消したり名前を変えたりしても、当時のまま読めるよう名前で残す。 */
  target: { connectionName: string; database: string; production: boolean };
  outcome: HistoryOutcome;
}

/**
 * 結果の概要。SELECT は rows、それ以外は updated に件数が入る。
 * 失敗のうち uncertain は、応答が届かなかったなどで DB で実行されたか分からないもの（「失敗」と言い切らない）。
 */
export type HistoryOutcome =
  | { ok: true; rows: number | null; updated: number | null; elapsedMs: number }
  | { ok: false; uncertain: boolean };

/** 実行した結果から、履歴に残す概要を作る。 */
export function outcomeOf(res: QueryResult): HistoryOutcome {
  const select = res.columns.length > 0;
  return {
    ok: true,
    rows: select ? res.rows.length : null,
    updated: select ? null : res.numberOfRecordsUpdated,
    elapsedMs: res.elapsedMs,
  };
}

/** 実行のエラーから、履歴に残す概要を作る。実行されたかの分け方は COMMIT のエラーと同じ。 */
export function failureOf(err: CommandError): HistoryOutcome {
  return { ok: false, uncertain: classifyCommitError(err) === "uncertain" };
}

/** 履歴を読み込む。壊れた値は捨てる。 */
export function loadHistory(storage: Pick<Storage, "getItem">): HistoryEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(HISTORY_KEY) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  // 以前の形で残っているエラーのメッセージは読み込まない。実行されたかが分からない形のものは「結果不明」にする
  return parsed
    .filter(isEntry)
    .slice(0, HISTORY_LIMIT)
    .map((e) => (e.outcome.ok ? e : { ...e, outcome: { ok: false, uncertain: e.outcome.uncertain !== false } }));
}

const isCount = (value: unknown) => value === null || typeof value === "number";

function isEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  const target = e.target as Record<string, unknown> | null;
  const outcome = e.outcome as Record<string, unknown> | null;
  return (
    typeof e.id === "string" &&
    typeof e.at === "string" &&
    typeof e.sql === "string" &&
    typeof e.truncated === "boolean" &&
    !!target &&
    typeof target.connectionName === "string" &&
    typeof target.database === "string" &&
    typeof target.production === "boolean" &&
    !!outcome &&
    (outcome.ok === false ||
      (outcome.ok === true &&
        isCount(outcome.rows) &&
        isCount(outcome.updated) &&
        typeof outcome.elapsedMs === "number"))
  );
}

/**
 * 新しい履歴を先頭に足す。SQL が長すぎれば先頭だけを残し、
 * 件数か SQL の合計の長さが上限を超えたら古いものを消す。
 */
export function addHistory(
  entries: HistoryEntry[],
  entry: Omit<HistoryEntry, "truncated">,
): HistoryEntry[] {
  const truncated = entry.sql.length > HISTORY_SQL_LIMIT;
  const sql = truncated ? entry.sql.slice(0, HISTORY_SQL_LIMIT) : entry.sql;
  const list = [{ ...entry, sql, truncated }, ...entries].slice(0, HISTORY_LIMIT);
  let total = 0;
  const kept = list.findIndex((e) => (total += e.sql.length) > HISTORY_TOTAL_SQL_LIMIT);
  return kept === -1 ? list : list.slice(0, kept);
}

/** SQL・接続先の名前・データベースのどれかに、空白で区切った語がすべて含まれる履歴（大文字と小文字は区別しない）。 */
export function filterHistory(entries: HistoryEntry[], query: string): HistoryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  return entries.filter((e) => {
    const text = `${e.sql}\n${e.target.connectionName}\n${e.target.database}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** 結果の概要（「12 行（34 ms）」など）。 */
export function outcomeText(outcome: HistoryOutcome): string {
  if (!outcome.ok) return outcome.uncertain ? msg.value.history.uncertain : msg.value.history.failed;
  if (outcome.rows !== null) return msg.value.history.rows(outcome.rows, outcome.elapsedMs);
  return msg.value.history.updated(outcome.updated ?? 0, outcome.elapsedMs);
}
