//! Amazon RDS Data API の呼び出しをまとめたモジュール。
//!
//! 認証情報は AWS の標準的な方法（プロファイル、SSO、環境変数など）で
//! Rust 側だけが扱い、画面（WebView）側には渡さない。

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use aws_config::retry::RetryConfig;
use aws_config::timeout::TimeoutConfig;
use aws_config::{BehaviorVersion, Region};
use aws_sdk_rdsdata::Client;
use aws_sdk_rdsdata::error::{DisplayErrorContext, ProvideErrorMetadata};
use aws_sdk_rdsdata::types::{ArrayValue, Field, SqlParameter};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::aws_login::{LoginCommand, LoginMethod};
use crate::i18n::tr;

/// Data API は 45 秒で時間切れのエラーを返すため、SDK 側はそれより長く待つ。
/// AWS のドキュメントでは 60 秒以上が推奨されている。
const SDK_TIMEOUT: Duration = Duration::from_secs(60);

/// JavaScript の Number で正確に表せる整数の最大値（2^53 - 1）。
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// SDK の自動リトライを無効にする設定。
///
/// SQL の実行やコミットは、サーバー側で処理済みでも応答だけが失われることがある。
/// SDK に再送させると INSERT などが二重に実行されるおそれがあるため、
/// 失敗はそのまま画面に返し、再実行するかどうかは利用者に任せる。
///
/// BEGIN と ROLLBACK は SDK の自動リトライを残している。BEGIN が二重に実行されても、
/// 使われないトランザクションは 3 分で自動的にロールバックされるだけで、データは変わらない。
/// ROLLBACK は何度実行しても結果が同じになる。
fn without_retry() -> aws_sdk_rdsdata::config::Builder {
    aws_sdk_rdsdata::config::Builder::default().retry_config(RetryConfig::disabled())
}

/// 画面から渡される接続先の設定。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionConfig {
    /// AWS プロファイル名。空なら既定の認証情報チェーンを使う。
    pub profile: Option<String>,
    pub region: String,
    /// Aurora DB クラスターの ARN。
    pub resource_arn: String,
    /// Secrets Manager に保存した DB 認証情報の ARN。
    pub secret_arn: String,
    pub database: Option<String>,
}

/// SQL のパラメーター（SQL の中では `:name` で参照する）。値は文字列か NULL で渡す。
#[derive(Debug, Clone, Deserialize)]
pub struct SqlParam {
    pub name: String,
    pub value: Option<String>,
}

impl SqlParam {
    fn to_sdk(&self) -> SqlParameter {
        let value = match &self.value {
            Some(v) => Field::StringValue(v.clone()),
            None => Field::IsNull(true),
        };
        SqlParameter::builder()
            .name(&self.name)
            .value(value)
            .build()
    }
}

/// クエリの実行結果。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub number_of_records_updated: i64,
    pub elapsed_ms: u128,
}

/// 画面に返すエラー。種類と、利用者向けの対処方法を添える。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandError {
    pub kind: ErrorKind,
    /// AWS が返したエラーコード（`BadRequestException` など）。
    /// 通信エラーや認証エラーのように AWS の応答がないときは `None`。
    pub code: Option<String>,
    pub message: String,
    pub hint: Option<String>,
    /// ログインが切れているときに、ログインに使うコマンド。画面の「ログイン」ボタンで使う。
    pub login: Option<LoginCommand>,
}

impl CommandError {
    /// AWS の応答によらない、このアプリが作るエラー（種類は Other、エラーコードとログインのコマンドはなし）。
    pub fn other(message: impl Into<String>, hint: Option<String>) -> Self {
        CommandError {
            kind: ErrorKind::Other,
            code: None,
            message: message.into(),
            hint,
            login: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    /// SSO のログインが切れている。
    SsoExpired,
    /// `aws login`（コンソールの認証情報）のログインが切れている。
    LoginExpired,
    /// 認証情報やプロファイルを読み込めない。
    Credentials,
    /// Aurora が自動一時停止から復帰している途中。
    DatabaseResuming,
    /// 結果が Data API の上限（1 MiB）を超えた。
    ResponseTooLarge,
    /// SQL が Data API の制限時間（45 秒）を超えた。
    StatementTimeout,
    /// トランザクションが既に終了している（時間切れなど）。
    TransactionNotFound,
    Other,
}

impl ErrorKind {
    /// 認証まわりのエラーなら、キャッシュしたクライアントを作り直す価値がある。
    pub fn is_credentials(self) -> bool {
        matches!(
            self,
            ErrorKind::SsoExpired | ErrorKind::LoginExpired | ErrorKind::Credentials
        )
    }
}

/// プロファイルとリージョンの組み合わせごとにクライアントを使い回す。
#[derive(Default)]
pub struct ClientCache {
    clients: Mutex<HashMap<CacheKey, Client>>,
}

type CacheKey = (Option<String>, String);

fn profile_name(conn: &ConnectionConfig) -> Option<String> {
    non_empty(conn.profile.as_deref())
}

/// 前後の空白を除き、空なら `None` にする。
pub fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

/// 画面から受け取ったリージョンの名前を確かめる（`ap-northeast-1` のように、英小文字・数字・ハイフンだけ）。
/// リージョンは AWS のエンドポイントのホスト名に入るため、`.` や `/` などを含む値で別のホストへ要求を送らないように、
/// SDK に渡す前に弾く。
pub fn check_region(region: &str) -> Result<(), CommandError> {
    let valid = !region.is_empty()
        && region
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if valid {
        Ok(())
    } else {
        Err(CommandError::other(
            tr(
                format!("リージョン「{region}」の書き方が正しくありません。"),
                format!("The region \"{region}\" is not valid."),
            ),
            Some(
                tr(
                    "ap-northeast-1 のように、英小文字・数字・ハイフンで入力してください。",
                    "Use lowercase letters, digits and hyphens, such as ap-northeast-1.",
                )
                .to_string(),
            ),
        ))
    }
}

/// プロファイル（`None` なら既定の認証情報チェーン）とリージョンから AWS の設定を読み込む。
pub async fn load_sdk_config(profile: Option<&str>, region: &str) -> aws_config::SdkConfig {
    let mut loader = aws_config::defaults(BehaviorVersion::latest())
        .region(Region::new(region.to_string()))
        .timeout_config(
            TimeoutConfig::builder()
                .operation_timeout(SDK_TIMEOUT)
                .operation_attempt_timeout(SDK_TIMEOUT)
                .read_timeout(SDK_TIMEOUT)
                .build(),
        );
    if let Some(profile) = profile {
        loader = loader.profile_name(profile);
    }
    loader.load().await
}

fn cache_key(conn: &ConnectionConfig) -> CacheKey {
    (profile_name(conn), conn.region.clone())
}

impl ClientCache {
    /// 接続先のプロファイルとリージョンに対応するクライアントを返す。なければ作ってキャッシュする。
    pub async fn get(&self, conn: &ConnectionConfig) -> Result<Client, CommandError> {
        check_region(&conn.region)?;
        let key = cache_key(conn);
        if let Some(client) = self.clients.lock().unwrap().get(&key) {
            return Ok(client.clone());
        }

        // 設定の読み込み（SSO を含む）は時間がかかることがあるため、ロックを外して行う。
        // 同時に読み込みが走った場合は、先に登録されたクライアントを使う。
        let client = Client::new(&load_sdk_config(key.0.as_deref(), &conn.region).await);
        Ok(self
            .clients
            .lock()
            .unwrap()
            .entry(key)
            .or_insert(client)
            .clone())
    }

    /// すべて捨てる。ログインし直したあと、新しいトークンを読み込ませる。
    pub fn clear(&self) {
        self.clients.lock().unwrap().clear();
    }

    /// キャッシュから外し、次の呼び出しで `~/.aws/config` などを読み直させる。
    pub fn evict(&self, conn: &ConnectionConfig) {
        self.clients.lock().unwrap().remove(&cache_key(conn));
    }
}

fn database(conn: &ConnectionConfig) -> Option<String> {
    conn.database.clone().filter(|d| !d.trim().is_empty())
}

fn api_error<E>(err: E, conn: &ConnectionConfig) -> CommandError
where
    E: std::error::Error + ProvideErrorMetadata,
{
    let code = err.code().map(str::to_string);
    classify_error(
        code.as_deref(),
        error_message(&err),
        profile_name(conn).as_deref(),
    )
}

/// 画面に出すエラーの文面。AWS が返したエラーなら「コード: メッセージ」だけにする
/// （`DisplayErrorContext` は HTTP の応答の中身まで含み、長くて読めないため）。
/// 通信や認証情報の読み込みなど、AWS の応答がないエラーは原因をたどれるよう全文を出す。
pub(crate) fn error_message<E>(err: &E) -> String
where
    E: std::error::Error + ProvideErrorMetadata,
{
    match (err.code(), err.message()) {
        (Some(code), Some(message)) => format!("{code}: {message}"),
        _ => format!("{}", DisplayErrorContext(err)),
    }
}

/// 認証情報の読み込みで、AWS CLI が保存したトークンのファイル（`~/.aws/<kind>/cache/*.json`）を読めなかったか。
/// ログアウトしたあとや、まだログインしていないときに起きる。`lower` は小文字にしたエラーの文面。
fn reads_token_cache(lower: &str, kind: &str) -> bool {
    // Windows のパスの区切り（エラーの文面ではエスケープされて \\ になることもある）を / にそろえる
    let normalized = lower.replace("\\\\", "/").replace('\\', "/");
    normalized.contains(&format!("/.aws/{kind}/cache/"))
}

/// ログインが切れているときの対処方法。`what` は切れているログイン（AWS / SSO）。
fn login_expired_hint(what: &str, command: &LoginCommand) -> String {
    let command = command.command_line();
    tr(
        format!(
            "{what} のログインが切れています。「ログイン」ボタンを押すか、ターミナルで `{command}` を実行してから、もう一度実行してください。"
        ),
        format!(
            "Your {what} login has expired. Press \"Log in\", or run `{command}` in a terminal, then try again."
        ),
    )
}

/// エラーコードとメッセージから種類を判定し、対処方法を添える。
pub(crate) fn classify_error(
    code: Option<&str>,
    message: String,
    profile: Option<&str>,
) -> CommandError {
    let lower = message.to_lowercase();
    // 認証まわりのエラーは AWS に届く前に起きるため、エラーコードを持たない。
    // コードがある（＝ DB や Data API が返した）エラーは、SQL の中に "profile" などの
    // 単語があっても認証エラーと見なさない。
    let local = code.is_none();
    let mut login = None;
    let (kind, hint) = if code == Some("DatabaseResumingException") {
        (
            ErrorKind::DatabaseResuming,
            tr(
                "Aurora が一時停止から復帰しています。数十秒待ってから、もう一度実行してください。",
                "Aurora is resuming from a pause. Wait a few tens of seconds, then run it again.",
            )
            .to_string(),
        )
    } else if code == Some("StatementTimeoutException") {
        (
            ErrorKind::StatementTimeout,
            tr(
"Data API は 45 秒を超える SQL を打ち切ります。条件を絞るか、処理を分けて実行してください。",
"The Data API stops SQL that takes longer than 45 seconds. Narrow the conditions or split up the work.",
).to_string(),
        )
    } else if lower.contains("response size limit") {
        (
            ErrorKind::ResponseTooLarge,
            tr(
"結果が Data API の上限（1 MiB）を超えました。LIMIT を付けるか、取得する列を減らしてください。",
"The result exceeded the Data API limit (1 MiB). Add LIMIT or select fewer columns.",
).to_string(),
        )
    } else if code == Some("TransactionNotFoundException")
        || (code.is_some() && is_transaction_gone(&lower))
    {
        (
            ErrorKind::TransactionNotFound,
            tr(
"トランザクションは既に終了しています（3 分間操作がないと自動で終了します）。",
"The transaction has already ended (it ends automatically after 3 minutes without activity).",
).to_string(),
        )
    } else if local && (lower.contains("login token") || reads_token_cache(&lower, "login")) {
        // `aws login` のトークンが切れているか、ない（ログアウトしたあとや、まだログインしていない）。
        // 例: "failed to refresh cached Login token: Your session has expired."
        //     "failed to read `C:\Users\...\.aws\login\cache\....json`"
        // SSO の判定より先に見る（キャッシュのパスに "sso" を含む利用者名などで、SSO と誤らないように）
        let command = login.insert(LoginCommand {
            method: LoginMethod::Console,
            profile: profile.map(str::to_string),
        });
        (ErrorKind::LoginExpired, login_expired_hint("AWS", command))
    } else if local
        && ((lower.contains("sso") && (lower.contains("expired") || lower.contains("token")))
            || reads_token_cache(&lower, "sso"))
    {
        let command = login.insert(LoginCommand {
            method: LoginMethod::Sso,
            profile: profile.map(str::to_string),
        });
        (ErrorKind::SsoExpired, login_expired_hint("SSO", command))
    } else if local && (lower.contains("credential") || lower.contains("profile")) {
        (
            ErrorKind::Credentials,
            tr(
"AWS の認証情報を読み込めませんでした。プロファイル名と ~/.aws/config の設定を確認してください。",
"Couldn't load the AWS credentials. Check the profile name and the settings in ~/.aws/config.",
).to_string(),
        )
    } else {
        return CommandError {
            kind: ErrorKind::Other,
            code: code.map(str::to_string),
            message,
            hint: None,
            login: None,
        };
    };
    CommandError {
        kind,
        code: code.map(str::to_string),
        message,
        hint: Some(hint),
        login,
    }
}

/// 時間切れの後も DB 側の処理を続けさせた文では、対処方法を「再実行せずに終わるのを待つ」に差し替える。
fn with_continued_hint(mut err: CommandError) -> CommandError {
    if err.kind == ErrorKind::StatementTimeout {
        err.hint = Some(
            tr(
"45 秒を過ぎたため、結果を受け取れませんでした。DB 側では処理が続いていることがあります。もう一度実行せず、SHOW PROCESSLIST（PostgreSQL では pg_stat_activity）で終わったことを確かめてから、変更の結果を確認してください。",
"The result wasn't received within 45 seconds, but the statement may still be running in the database. Don't run it again. Check SHOW PROCESSLIST (pg_stat_activity in PostgreSQL) until it has finished, then check the result of the change.",
).to_string(),
        );
    }
    err
}

/// 1 文を実行する。`transaction_id` がなければ自動コミットされる。
/// `continue_after_timeout` なら、Data API の制限時間（45 秒）を過ぎても DB 側の処理を止めない
/// （DDL を途中で止めると、データ構造が壊れるおそれがあるため）。その場合もエラーは返る。
pub async fn execute_sql(
    client: &Client,
    conn: &ConnectionConfig,
    sql: &str,
    parameters: &[SqlParam],
    transaction_id: Option<String>,
    continue_after_timeout: bool,
) -> Result<QueryResult, CommandError> {
    let started = Instant::now();
    let output = client
        .execute_statement()
        .resource_arn(&conn.resource_arn)
        .secret_arn(&conn.secret_arn)
        .set_database(database(conn))
        .set_transaction_id(transaction_id.filter(|t| !t.is_empty()))
        .sql(sql)
        .set_parameters(if parameters.is_empty() {
            None
        } else {
            Some(parameters.iter().map(SqlParam::to_sdk).collect())
        })
        .include_result_metadata(true)
        .continue_after_timeout(continue_after_timeout)
        .customize()
        .config_override(without_retry())
        .send()
        .await
        .map_err(|e| {
            let err = api_error(e, conn);
            if continue_after_timeout {
                with_continued_hint(err)
            } else {
                err
            }
        })?;

    let columns = output
        .column_metadata()
        .iter()
        .map(|c| c.label().or(c.name()).unwrap_or_default().to_string())
        .collect();
    let rows = output
        .records()
        .iter()
        .map(|record| record.iter().map(field_to_json).collect())
        .collect();

    Ok(QueryResult {
        columns,
        rows,
        number_of_records_updated: output.number_of_records_updated(),
        elapsed_ms: started.elapsed().as_millis(),
    })
}

/// トランザクションを開始し、その ID を返す。
pub async fn begin_transaction(
    client: &Client,
    conn: &ConnectionConfig,
) -> Result<String, CommandError> {
    let output = client
        .begin_transaction()
        .resource_arn(&conn.resource_arn)
        .secret_arn(&conn.secret_arn)
        .set_database(database(conn))
        .send()
        .await
        .map_err(|e| api_error(e, conn))?;
    output.transaction_id().map(str::to_string).ok_or_else(|| {
        CommandError::other(
            tr(
                "トランザクション ID が返されませんでした",
                "No transaction ID was returned",
            ),
            None,
        )
    })
}

/// トランザクションをコミットし、Data API が返す状態の文字列を返す。自動リトライはしない。
pub async fn commit_transaction(
    client: &Client,
    conn: &ConnectionConfig,
    transaction_id: &str,
) -> Result<String, CommandError> {
    let output = client
        .commit_transaction()
        .resource_arn(&conn.resource_arn)
        .secret_arn(&conn.secret_arn)
        .transaction_id(transaction_id)
        .customize()
        .config_override(without_retry())
        .send()
        .await
        .map_err(|e| api_error(e, conn))?;
    Ok(output.transaction_status().unwrap_or_default().to_string())
}

/// トランザクションをロールバックし、Data API が返す状態の文字列を返す。
pub async fn rollback_transaction(
    client: &Client,
    conn: &ConnectionConfig,
    transaction_id: &str,
) -> Result<String, CommandError> {
    let output = client
        .rollback_transaction()
        .resource_arn(&conn.resource_arn)
        .secret_arn(&conn.secret_arn)
        .transaction_id(transaction_id)
        .send()
        .await
        .map_err(|e| api_error(e, conn))?;
    Ok(output.transaction_status().unwrap_or_default().to_string())
}

/// Data API が「トランザクションが見つからない（既に終了した）」と、
/// `TransactionNotFoundException` 以外のコード（`BadRequestException` など）で返したエラーか。
///
/// DB が返した SQL のエラー（PostgreSQL の `invalid transaction termination` など）は、
/// トランザクションがまだ残っていることがあるため含めない。DB のエラーには SQLState や
/// エラー番号が付くので、それで見分ける。
fn is_transaction_gone(lower: &str) -> bool {
    if lower.contains("sqlstate") || lower.contains("database error code") {
        return false;
    }
    (lower.contains("transaction") && lower.contains("not found"))
        || lower.contains("invalid transaction id")
}

/// Data API の値を画面に渡す JSON 値に変換する。
fn field_to_json(field: &Field) -> Value {
    match field {
        Field::IsNull(_) => Value::Null,
        Field::BooleanValue(b) => Value::Bool(*b),
        Field::LongValue(n) => long_to_json(*n),
        Field::DoubleValue(f) => double_to_json(*f),
        Field::StringValue(s) => Value::String(s.clone()),
        Field::BlobValue(blob) => Value::String(to_hex(blob.as_ref())),
        Field::ArrayValue(array) => array_to_json(array),
        _ => Value::String(tr("(未対応の型)", "(unsupported type)").to_string()),
    }
}

fn array_to_json(array: &ArrayValue) -> Value {
    match array {
        ArrayValue::BooleanValues(v) => Value::from(v.clone()),
        ArrayValue::LongValues(v) => Value::Array(
            v.iter()
                .map(|n| n.map(long_to_json).unwrap_or(Value::Null))
                .collect(),
        ),
        ArrayValue::DoubleValues(v) => Value::Array(
            v.iter()
                .map(|f| f.map(double_to_json).unwrap_or(Value::Null))
                .collect(),
        ),
        ArrayValue::StringValues(v) => Value::from(v.clone()),
        ArrayValue::ArrayValues(v) => Value::Array(
            v.iter()
                .map(|a| a.as_ref().map(array_to_json).unwrap_or(Value::Null))
                .collect(),
        ),
        _ => Value::String(tr("(未対応の配列型)", "(unsupported array type)").to_string()),
    }
}

/// 浮動小数点数を JSON に変換する。
///
/// JSON では NaN や無限大を表せず、そのままでは NULL と区別できなくなるため、文字列にする。
fn double_to_json(f: f64) -> Value {
    serde_json::Number::from_f64(f)
        .map(Value::Number)
        .unwrap_or_else(|| Value::String(f.to_string()))
}

/// 整数を JSON に変換する。
///
/// 画面側の JavaScript では 2^53 を超える整数が丸められてしまうため、
/// その範囲を超える値は文字列にして、桁を失わずに表示できるようにする。
fn long_to_json(n: i64) -> Value {
    if (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&n) {
        Value::from(n)
    } else {
        Value::String(n.to_string())
    }
}

/// バイナリ値は `0x` 付きの 16 進文字列で表示する。
fn to_hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::with_capacity(2 + bytes.len() * 2);
    s.push_str("0x");
    for b in bytes {
        // String への書き込みは失敗しない
        let _ = write!(s, "{b:02x}");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_smithy_types::Blob;
    use aws_smithy_types::error::ErrorMetadata;

    #[test]
    fn shows_only_code_and_message_for_aws_errors() {
        let err = ErrorMetadata::builder()
            .code("TransactionNotFoundException")
            .message("Transaction error: transaction has been terminated due to an idleness")
            .build();
        assert_eq!(
            error_message(&err),
            "TransactionNotFoundException: Transaction error: transaction has been terminated due to an idleness"
        );
        // コードがないエラーは、たどれるように全文を出す
        let local = ErrorMetadata::builder().message("no credentials").build();
        assert_eq!(
            error_message(&local),
            format!("{}", DisplayErrorContext(&local))
        );
    }

    #[test]
    fn accepts_only_plain_region_names() {
        assert!(check_region("ap-northeast-1").is_ok());
        assert!(check_region("us-gov-west-1").is_ok());
        // ホスト名を変えられる値や空は弾く
        for bad in [
            "",
            "ap-northeast-1.example.com",
            "evil.com/",
            "AP-NORTHEAST-1",
            "a b",
        ] {
            assert!(check_region(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn serializes_error_in_the_shape_the_screen_expects() {
        // 画面（src/lib/api.ts の CommandError / ErrorKind）と同じ形。変えるときは両方を直す
        let err = CommandError {
            kind: ErrorKind::TransactionNotFound,
            code: Some("BadRequestException".to_string()),
            message: "m".to_string(),
            hint: None,
            login: None,
        };
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            serde_json::json!({
                "kind": "transaction_not_found",
                "code": "BadRequestException",
                "message": "m",
                "hint": null,
                "login": null
            })
        );
        // 画面の ERROR_KINDS（src/lib/api.ts）と同じ値。`_` を使わないので、種類を足すとここがコンパイルエラーになる
        fn screen_value(kind: ErrorKind) -> &'static str {
            match kind {
                ErrorKind::SsoExpired => "sso_expired",
                ErrorKind::LoginExpired => "login_expired",
                ErrorKind::Credentials => "credentials",
                ErrorKind::DatabaseResuming => "database_resuming",
                ErrorKind::ResponseTooLarge => "response_too_large",
                ErrorKind::StatementTimeout => "statement_timeout",
                ErrorKind::TransactionNotFound => "transaction_not_found",
                ErrorKind::Other => "other",
            }
        }
        for kind in [
            ErrorKind::SsoExpired,
            ErrorKind::LoginExpired,
            ErrorKind::Credentials,
            ErrorKind::DatabaseResuming,
            ErrorKind::ResponseTooLarge,
            ErrorKind::StatementTimeout,
            ErrorKind::TransactionNotFound,
            ErrorKind::Other,
        ] {
            assert_eq!(serde_json::to_value(kind).unwrap(), screen_value(kind));
        }
    }

    #[test]
    fn converts_parameters_to_string_or_null() {
        let p = SqlParam {
            name: "p1".into(),
            value: Some("abc".into()),
        }
        .to_sdk();
        assert_eq!(p.name(), Some("p1"));
        assert_eq!(p.value(), Some(&Field::StringValue("abc".into())));
        let p = SqlParam {
            name: "p2".into(),
            value: None,
        }
        .to_sdk();
        assert_eq!(p.value(), Some(&Field::IsNull(true)));
    }

    #[test]
    fn converts_scalar_fields() {
        assert_eq!(field_to_json(&Field::IsNull(true)), Value::Null);
        assert_eq!(field_to_json(&Field::LongValue(42)), Value::from(42));
        assert_eq!(field_to_json(&Field::BooleanValue(true)), Value::Bool(true));
        assert_eq!(
            field_to_json(&Field::StringValue("abc".into())),
            Value::String("abc".into())
        );
        assert_eq!(
            field_to_json(&Field::BlobValue(Blob::new(vec![0x01, 0xab]))),
            Value::String("0x01ab".into())
        );
    }

    #[test]
    fn keeps_large_integers_exact() {
        assert_eq!(
            field_to_json(&Field::LongValue(MAX_SAFE_INTEGER)),
            Value::from(MAX_SAFE_INTEGER)
        );
        assert_eq!(
            field_to_json(&Field::LongValue(MAX_SAFE_INTEGER + 1)),
            Value::String("9007199254740992".into())
        );
        assert_eq!(
            field_to_json(&Field::LongValue(i64::MIN)),
            Value::String("-9223372036854775808".into())
        );
        assert_eq!(
            field_to_json(&Field::ArrayValue(ArrayValue::LongValues(vec![
                Some(1),
                Some(i64::MAX),
                None
            ]))),
            serde_json::json!([1, "9223372036854775807", null])
        );
    }

    #[test]
    fn classifies_errors() {
        let e = classify_error(Some("DatabaseResumingException"), "resuming".into(), None);
        assert_eq!(e.kind, ErrorKind::DatabaseResuming);
        let e = classify_error(
            Some("BadRequestException"),
            "Database returned more than the allowed response size limit".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::ResponseTooLarge);
        let e = classify_error(
            Some("BadRequestException"),
            "Transaction AQC1 is not found".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::TransactionNotFound);
        let e = classify_error(None, "the SSO session has expired".into(), Some("dev"));
        assert_eq!(e.kind, ErrorKind::SsoExpired);
        assert!(e.hint.unwrap().contains("aws sso login --profile dev"));
        assert_eq!(e.login.unwrap().method, LoginMethod::Sso);
        // `aws login` のトークン切れ（実際の文面の一部）
        let e = classify_error(
            None,
            "an error occurred while loading credentials: failed to refresh cached Login token: Your session has expired. Please reauthenticate.".into(),
            Some("stg"),
        );
        assert_eq!(e.kind, ErrorKind::LoginExpired);
        assert!(e.hint.unwrap().contains("aws login --profile stg"));
        assert_eq!(
            e.login,
            Some(LoginCommand {
                method: LoginMethod::Console,
                profile: Some("stg".into())
            })
        );
        // ログアウトしたあと（`aws login` のトークンのファイルがない。実際の文面の一部）
        let e = classify_error(
            None,
            r#"an error occurred while loading credentials: failed to read `C:\Users\me\.aws\login\cache\9a0d.json`: 指定されたファイルが見つかりません。 (os error 2) (DispatchFailure(... path: \"C:\\Users\\me\\.aws\\login\\cache\\9a0d.json\" ...))"#.into(),
            Some("prd"),
        );
        assert_eq!(e.kind, ErrorKind::LoginExpired);
        assert_eq!(e.login.unwrap().method, LoginMethod::Console);
        // macOS / Linux のパス
        let e = classify_error(
            None,
            "failed to read `/home/me/.aws/login/cache/9a0d.json`: No such file".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::LoginExpired);
        // SSO のトークンのファイルがない
        let e = classify_error(
            None,
            r"failed to read `C:\Users\me\.aws\sso\cache\abc.json`: not found".into(),
            Some("dev"),
        );
        assert_eq!(e.kind, ErrorKind::SsoExpired);
        // 利用者名に sso を含んでも、`aws login` のファイルなら `aws login` と判定する
        let e = classify_error(
            None,
            "failed to read `/home/ssouser/.aws/login/cache/x.json`: token not found".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::LoginExpired);
        let e = classify_error(
            Some("BadRequestException"),
            "relation \"profile\" does not exist".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::Other);
        assert_eq!(e.code.as_deref(), Some("BadRequestException"));
        assert!(e.hint.is_none());
        let e = classify_error(None, "dispatch failure: io error".into(), None);
        assert_eq!(e.kind, ErrorKind::Other);
        assert!(e.code.is_none());
    }

    #[test]
    fn classifies_transaction_gone_only_for_data_api_errors() {
        let e = classify_error(
            Some("BadRequestException"),
            "Invalid transaction ID".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::TransactionNotFound);
        // 専用のコードなら、メッセージによらない
        let e = classify_error(Some("TransactionNotFoundException"), "".into(), None);
        assert_eq!(e.kind, ErrorKind::TransactionNotFound);
        // DB が返した SQL のエラーは、トランザクションが残っていることがある
        let e = classify_error(
            Some("DatabaseErrorException"),
            "ERROR: invalid transaction termination; SQLState: 2D000".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::Other);
        let e = classify_error(
            Some("BadRequestException"),
            "Database error code: 1064. Message: near 'transaction x is not found'".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::Other);
        // AWS の応答がないエラーは、トランザクションの状態とは関係ない
        let e = classify_error(None, "transaction is not found".into(), None);
        assert_eq!(e.kind, ErrorKind::Other);
    }

    #[test]
    fn classifies_statement_timeout() {
        let e = classify_error(Some("StatementTimeoutException"), "timeout".into(), None);
        assert_eq!(e.kind, ErrorKind::StatementTimeout);
        assert!(e.hint.is_some());
    }

    #[test]
    fn replaces_hint_only_for_continued_timeout() {
        let timeout = classify_error(Some("StatementTimeoutException"), "timeout".into(), None);
        let stopped = timeout.hint.clone();
        let e = with_continued_hint(timeout);
        assert_eq!(e.kind, ErrorKind::StatementTimeout);
        assert!(e.hint.is_some() && e.hint != stopped);
        // ほかのエラーの対処方法は変えない
        let e = with_continued_hint(classify_error(
            Some("BadRequestException"),
            "syntax error".into(),
            None,
        ));
        assert!(e.hint.is_none());
    }

    #[test]
    fn classifies_credentials_only_without_code() {
        let e = classify_error(
            None,
            "failed to load credentials for profile dev".into(),
            Some("dev"),
        );
        assert_eq!(e.kind, ErrorKind::Credentials);
        assert!(e.kind.is_credentials());
        // コードがある（AWS や DB が返した）エラーは、"credential" を含んでも認証エラーにしない
        let e = classify_error(
            Some("BadRequestException"),
            "column \"credential\" does not exist".into(),
            None,
        );
        assert_eq!(e.kind, ErrorKind::Other);
    }

    #[test]
    fn keeps_non_finite_doubles_distinct_from_null() {
        assert_eq!(
            field_to_json(&Field::DoubleValue(1.5)),
            serde_json::json!(1.5)
        );
        assert_eq!(
            field_to_json(&Field::DoubleValue(f64::NAN)),
            Value::String("NaN".into())
        );
        assert_eq!(
            field_to_json(&Field::ArrayValue(ArrayValue::DoubleValues(vec![
                Some(1.5),
                Some(f64::INFINITY),
                None
            ]))),
            serde_json::json!([1.5, "inf", null])
        );
    }

    #[test]
    fn converts_nested_arrays() {
        let nested = ArrayValue::ArrayValues(vec![
            Some(ArrayValue::LongValues(vec![Some(1), None])),
            Some(ArrayValue::StringValues(vec![Some("a".into())])),
        ]);
        assert_eq!(
            field_to_json(&Field::ArrayValue(nested)),
            serde_json::json!([[1, null], ["a"]])
        );
    }
}
