import { invoke } from "@tauri-apps/api/core";
import type { ExportFormat } from "./exportResult";
import { msg, type Language } from "./i18n";
import type { Dialect } from "./sql";

/** 接続先の設定。認証情報そのものは持たず、AWS プロファイル名と ARN だけを扱う。 */
export interface ConnectionConfig {
  profile: string;
  region: string;
  resourceArn: string;
  secretArn: string;
  database: string;
  /**
   * DB エンジン。SQL の文字列やコメントの書き方が異なるため、文の切り出しと危険な SQL の判定に使う。
   * 空なら未選択で、SQL を実行できない。Rust 側では使わない。
   */
  engine: Dialect | "";
  /** 本番環境として扱う。画面で目立たせ、変更系の SQL の前に確認を出す。Rust 側では使わない。 */
  production: boolean;
}

/** 接続先の設定のうち、実行先のデータベースを除いたもの。 */
export type ConnectionFields = Omit<ConnectionConfig, "database">;

/**
 * エラーの種類の一覧。Rust 側の `ErrorKind` と同じ値。Rust 側のテスト（data_api.rs）は、種類を足すと
 * コンパイルエラーになるように書いてあるので、そこで気づいたらこの一覧にも足す。
 */
const ERROR_KINDS = [
  "sso_expired",
  "login_expired",
  "credentials",
  "database_resuming",
  "response_too_large",
  "statement_timeout",
  "transaction_not_found",
  "other",
] as const;

/** エラーの種類。 */
export type ErrorKind = (typeof ERROR_KINDS)[number];

/** Rust 側から返されるエラー。 */
export interface CommandError {
  kind: ErrorKind;
  /** AWS が返したエラーコード。通信エラーなど AWS の応答がないときは null。 */
  code: string | null;
  message: string;
  hint: string | null;
  /** ログインが切れているときに、ログインに使うコマンド。`awsLogin` には `profile` を渡す。 */
  login?: LoginCommand | null;
}

/** AWS CLI のログインのコマンド。Rust 側の `LoginCommand` と同じ形。 */
export interface LoginCommand {
  method: "sso" | "console";
  profile: string | null;
}

/** 画面側で作るエラー（AWS の応答ではないもの）。 */
export function appError(message: string, hint: string | null = null): CommandError {
  return { kind: "other", code: null, message, hint, login: null };
}

/**
 * invoke が投げた値を CommandError にそろえる。Rust 側のエラーの形でなければ、文字列にして other にする。
 * 知らない kind（Rust 側だけに足された種類など）は other として扱う。
 */
export function toCommandError(e: unknown): CommandError {
  if (e && typeof e === "object" && "kind" in e && "message" in e) {
    const v = e as Partial<Record<keyof CommandError, unknown>>;
    return {
      kind: ERROR_KINDS.find((k) => k === v.kind) ?? "other",
      code: typeof v.code === "string" ? v.code : null,
      message: String(v.message),
      hint: typeof v.hint === "string" ? v.hint : null,
      login: (v.login as LoginCommand | null | undefined) ?? null,
    };
  }
  return appError(String(e));
}

/** AWS が要求を受け付けなかったエラーコード。COMMIT は実行されておらず、トランザクションは続いている。 */
const NOT_PROCESSED_CODES = new Set([
  "AccessDeniedException",
  "ForbiddenException",
  "ThrottlingException",
  "ValidationException",
  "NotFoundException",
  "DatabaseNotFoundException",
  "HttpEndpointNotEnabledException",
  "InvalidResourceStateException",
  "InvalidSecretException",
  "SecretsErrorException",
]);

/** DB がエラーを返したコード。COMMIT が拒否された（遅延制約の違反など）。 */
const DB_REJECTED_CODES = new Set(["BadRequestException", "DatabaseErrorException"]);

/** COMMIT のエラーの分類。`classifyCommitError` を参照。 */
export type CommitFailure = "not_processed" | "rejected" | "uncertain";

/**
 * COMMIT のエラーを、コミットされたかどうかの観点で分ける。
 * SQL の実行履歴（`history.ts` の `failureOf`）でも、実行されたかどうかを分けるのに使っている。分け方を変えるときは両方を確かめる。
 * - not_processed: COMMIT は実行されていない。トランザクションは続いている
 * - rejected: DB が COMMIT を拒否した。コミットされていない
 * - uncertain: 応答がない通信エラーやサーバー側のエラーで、コミット済みのことがある
 */
export function classifyCommitError(err: CommandError): CommitFailure {
  if (err.kind === "sso_expired" || err.kind === "login_expired" || err.kind === "credentials") return "not_processed"; // AWS に届いていない
  if (!err.code) return "uncertain";
  if (NOT_PROCESSED_CODES.has(err.code)) return "not_processed";
  // MySQL の接続切れは BadRequestException で返ることがあり、COMMIT の途中で切れたのかもしれない
  if (DB_REJECTED_CODES.has(err.code) && !/communications link failure|connection/i.test(err.message)) {
    return "rejected";
  }
  return "uncertain";
}

/**
 * COMMIT が失敗したときに、エラーの対処方法に添える説明。コミットされたかどうかを利用者に伝える。
 * `retried` は、前回の COMMIT の結果が分からず、やり直したときに true。
 */
export function commitFailureNote(failure: CommitFailure, retried: boolean): string {
  switch (failure) {
    case "not_processed":
      return retried
        ? msg.value.transaction.commitNotProcessedRetried
        : msg.value.transaction.commitNotProcessed;
    case "rejected":
      // 再実行のときも、トランザクションが残っていたので前回の COMMIT はコミットされていない
      return msg.value.transaction.commitRejected;
    case "uncertain":
      return msg.value.transaction.commitUncertain;
  }
}

/** 結果の 1 つのセルの値。2^53 を超える整数とバイナリ（`0x` 付きの 16 進）は文字列で届く。 */
export type CellValue = string | number | boolean | null | CellValue[];

/** SQL の実行結果。`columns` が空なら更新系の文で、`numberOfRecordsUpdated` に件数が入る。 */
export interface QueryResult {
  columns: string[];
  rows: CellValue[][];
  numberOfRecordsUpdated: number;
  elapsedMs: number;
}

/** SQL のパラメーター（SQL の中では `:name` で参照する）。値は文字列か NULL（null）で渡す。 */
export interface SqlParameter {
  name: string;
  value: string | null;
}

/**
 * 1 文を実行する。`transactionId` が null なら自動コミットされる。
 * `continueAfterTimeout` が true なら、Data API の制限時間（45 秒）を過ぎても DB 側の処理を止めない（エラーは返る）。
 */
export function executeSql(
  conn: ConnectionConfig,
  sql: string,
  transactionId: string | null,
  parameters: SqlParameter[] = [],
  continueAfterTimeout = false,
): Promise<QueryResult> {
  return invoke("execute_sql", { conn, sql, transactionId, parameters, continueAfterTimeout });
}

/** トランザクションを開始し、その ID を返す。 */
export function beginTransaction(conn: ConnectionConfig): Promise<string> {
  return invoke("begin_transaction", { conn });
}

/** トランザクションをコミットする。戻り値は Data API が返す英語の状態の文字列。 */
export function commitTransaction(conn: ConnectionConfig, transactionId: string): Promise<string> {
  return invoke("commit_transaction", { conn, transactionId });
}

/** トランザクションをロールバックする。戻り値は Data API が返す英語の状態の文字列。 */
export function rollbackTransaction(conn: ConnectionConfig, transactionId: string): Promise<string> {
  return invoke("rollback_transaction", { conn, transactionId });
}

/**
 * AWS CLI でブラウザからログインし、終わるまで待つ（最大 5 分。`cancelAwsLogin` で中止できる）。
 * SSO（`aws sso login`）か `aws login` かは、Rust 側がプロファイルの設定から決める。空なら既定のプロファイル。
 */
export function awsLogin(profile: string): Promise<"logged_in" | "cancelled"> {
  return invoke("aws_login", { profile: profile || null });
}

/** プロファイルのログイン状態。Rust 側の `LoginStatus` と同じ値。 */
export type LoginStatus = "logged_in" | "logged_out" | "not_applicable" | "unknown";

/** プロファイルのログイン状態を確かめる（空なら既定のプロファイル）。 */
export function loginStatus(profile: string): Promise<LoginStatus> {
  return invoke("login_status", { profile: profile || null });
}

/**
 * AWS CLI でログアウトする（手元に保存された認証情報を消す。空なら既定のプロファイル）。
 * SSO（`aws sso logout`）は、AWS CLI の仕様ですべての SSO のプロファイルが対象になる。
 */
export function awsLogout(profile: string): Promise<void> {
  return invoke("aws_logout", { profile: profile || null });
}

/** プロファイルのログインの方法。ブラウザでログインする設定でなければ null。 */
export function profileLoginMethod(profile: string): Promise<LoginCommand["method"] | null> {
  return invoke("profile_login_method", { profile: profile || null });
}

/** 途中のログインを中止する（`awsLogin` は "cancelled" を返す）。 */
export function cancelAwsLogin(): Promise<void> {
  return invoke("cancel_aws_login");
}

/** Rust 側で作る文言（エラーの対処方法や保存のダイアログ）の言語を切り替える。 */
export function setLanguage(language: Language): Promise<void> {
  return invoke("set_language", { language });
}

/** 接続設定で選べる AWS プロファイル。認証情報は含まない。 */
export interface ProfileSummary {
  name: string;
  /** プロファイルに設定されたリージョン。 */
  region: string | null;
}

/** AWS の設定ファイル（~/.aws/config と ~/.aws/credentials）に定義されたプロファイルを、名前の順に取得する。 */
export function listProfiles(): Promise<ProfileSummary[]> {
  return invoke("list_profiles");
}

/** 接続設定で選べる Aurora クラスター。 */
export interface ClusterSummary {
  identifier: string;
  arn: string;
  /** `aurora-mysql` または `aurora-postgresql`。 */
  engine: string;
  engineVersion: string | null;
  status: string | null;
  /** Data API（HTTP エンドポイント）が有効か。 */
  dataApiEnabled: boolean;
  /** RDS が管理するマスターユーザーのシークレット ARN。 */
  masterUserSecretArn: string | null;
}

/** 接続設定で選べるシークレット。値は含まない。 */
export interface SecretSummary {
  name: string;
  arn: string;
  description: string | null;
}

/** 一覧の取得結果。`truncated` なら件数の上限で打ち切った。 */
export interface ListResult<T> {
  items: T[];
  truncated: boolean;
}

/** クラスターとシークレットのどちらか一方の取得結果。 */
export type Fetched<T> = { status: "ok"; value: ListResult<T> } | { status: "error"; value: CommandError };

/** 接続設定で選べるクラスターとシークレットの一覧。 */
export interface ResourceLists {
  clusters: Fetched<ClusterSummary>;
  secrets: Fetched<SecretSummary>;
}

/** クラスターとシークレットの一覧を取得する。片方だけ失敗しても、もう片方は返る。 */
export function listResources(profile: string, region: string): Promise<ResourceLists> {
  return invoke("list_resources", { profile: profile || null, region });
}

/** クラスターのエンジン名から、SQL の切り出しに使う DB エンジンを決める。分からなければ空。 */
export function dialectOf(engine: string): Dialect | "" {
  if (engine.startsWith("aurora-postgresql")) return "postgresql";
  if (engine.startsWith("aurora-mysql")) return "mysql";
  return "";
}

/**
 * クラスターを選んだときのシークレット ARN を決める。
 * クラスターに RDS 管理のシークレットがあり、今の値が空か、一覧にあるどれかのクラスターの管理シークレットなら置き換える。
 * 利用者が自分で選んだシークレットは変えない。
 */
export function secretForCluster(current: string, clusters: ClusterSummary[], next: ClusterSummary): string {
  if (!next.masterUserSecretArn) return current;
  if (current === "" || clusters.some((c) => c.masterUserSecretArn === current)) {
    return next.masterUserSecretArn;
  }
  return current;
}

/** シークレットの一覧で、選んだクラスターの管理シークレットを先頭に出す。 */
export function sortSecretsForCluster(secrets: SecretSummary[], cluster: ClusterSummary | undefined): SecretSummary[] {
  const master = cluster?.masterUserSecretArn;
  if (!master) return secrets;
  return [...secrets.filter((s) => s.arn === master), ...secrets.filter((s) => s.arn !== master)];
}

/**
 * 接続テストの結果を区別するための鍵。プロファイル・リージョン・クラスター・シークレットのどれかが
 * 変わったら別の接続先として扱う（エンジンと本番の設定はつながるかどうかに関係しないので含めない）。
 */
export function connectionKey(conn: ConnectionFields): string {
  return JSON.stringify([conn.profile, conn.region, conn.resourceArn, conn.secretArn]);
}

/**
 * 接続先の項目に実行先のデータベースを足して、Data API の呼び出しに使う接続設定を作る。
 * `database` が空なら、シークレットの既定のデータベースにつなぐ（接続テストやデータベースの一覧の取得で使う）。
 */
export function toConfig(conn: ConnectionFields, database: string): ConnectionConfig {
  return {
    profile: conn.profile,
    region: conn.region,
    resourceArn: conn.resourceArn,
    secretArn: conn.secretArn,
    database,
    engine: conn.engine,
    production: conn.production,
  };
}

/** 2 つの接続設定が、同じ実行先か（項目をすべて比べる）。 */
export function sameConfig(a: ConnectionConfig, b: ConnectionConfig): boolean {
  return (
    connectionKey(a) === connectionKey(b) &&
    a.database === b.database &&
    a.engine === b.engine &&
    a.production === b.production
  );
}

/**
 * 実行結果を書き出した中身を、保存のダイアログで選んだファイルに保存する。
 * 保存したパスを返す。ダイアログを閉じた（キャンセルした）ら null。
 */
export function exportResult(format: ExportFormat, fileName: string, contents: string): Promise<string | null> {
  return invoke("export_result", { format, fileName, contents });
}
