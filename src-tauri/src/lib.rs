mod aws_login;
mod aws_resources;
mod data_api;
mod export;
mod i18n;

use aws_login::{AwsCli, LoginMethod, LoginOutcome, LoginStatus};
use aws_resources::{ProfileSummary, ResourceLists};
use data_api::{ClientCache, CommandError, ConnectionConfig, QueryResult, SqlParam};
use export::ExportFormat;
use i18n::Language;
use tauri::{Manager, RunEvent, State, WebviewWindow};

/// 認証エラーのときはクライアントを作り直し、`aws sso login` や設定ファイルの
/// 変更を、アプリを再起動しなくても反映できるようにする。
fn evict_on_credentials_error<T>(
    cache: &ClientCache,
    conn: &ConnectionConfig,
    result: &Result<T, CommandError>,
) {
    if matches!(result, Err(e) if e.kind.is_credentials()) {
        cache.evict(conn);
    }
}

#[tauri::command]
async fn execute_sql(
    cache: State<'_, ClientCache>,
    conn: ConnectionConfig,
    sql: String,
    parameters: Option<Vec<SqlParam>>,
    transaction_id: Option<String>,
    continue_after_timeout: bool,
) -> Result<QueryResult, CommandError> {
    let client = cache.get(&conn).await?;
    let parameters = parameters.unwrap_or_default();
    let result = data_api::execute_sql(
        &client,
        &conn,
        &sql,
        &parameters,
        transaction_id,
        continue_after_timeout,
    )
    .await;
    evict_on_credentials_error(&cache, &conn, &result);
    result
}

#[tauri::command]
async fn begin_transaction(
    cache: State<'_, ClientCache>,
    conn: ConnectionConfig,
) -> Result<String, CommandError> {
    let client = cache.get(&conn).await?;
    let result = data_api::begin_transaction(&client, &conn).await;
    evict_on_credentials_error(&cache, &conn, &result);
    result
}

#[tauri::command]
async fn commit_transaction(
    cache: State<'_, ClientCache>,
    conn: ConnectionConfig,
    transaction_id: String,
) -> Result<String, CommandError> {
    let client = cache.get(&conn).await?;
    let result = data_api::commit_transaction(&client, &conn, &transaction_id).await;
    evict_on_credentials_error(&cache, &conn, &result);
    result
}

#[tauri::command]
async fn rollback_transaction(
    cache: State<'_, ClientCache>,
    conn: ConnectionConfig,
    transaction_id: String,
) -> Result<String, CommandError> {
    let client = cache.get(&conn).await?;
    let result = data_api::rollback_transaction(&client, &conn, &transaction_id).await;
    evict_on_credentials_error(&cache, &conn, &result);
    result
}

/// 接続設定で選べるように、Aurora クラスターとシークレットの一覧（名前と ARN など。値は含まない）を返す。
#[tauri::command]
async fn list_resources(profile: Option<String>, region: String) -> ResourceLists {
    aws_resources::list_resources(profile, &region).await
}

/// 接続設定で選べるように、AWS の設定ファイルに定義されたプロファイルの一覧（名前とリージョンだけ）を返す。
#[tauri::command]
async fn list_profiles() -> Result<Vec<ProfileSummary>, CommandError> {
    aws_resources::list_profiles().await
}

/// プロファイルの設定（SSO か `aws login` か）に合わせて、AWS CLI でブラウザからログインし、終わるまで待つ。
/// `profile` が `None` なら既定のプロファイル。ログインできたら、古いトークンを持つクライアントを捨てて、
/// 次の実行で新しいトークンを読み込ませる。
#[tauri::command]
async fn aws_login(
    cache: State<'_, ClientCache>,
    cli: State<'_, AwsCli>,
    profile: Option<String>,
) -> Result<LoginOutcome, CommandError> {
    let outcome = aws_login::login_profile(profile, &cli).await?;
    if outcome == LoginOutcome::LoggedIn {
        cache.clear();
    }
    Ok(outcome)
}

/// プロファイルのログイン状態を確かめる。`profile` が `None` なら既定のプロファイル。
#[tauri::command]
async fn login_status(profile: Option<String>) -> LoginStatus {
    aws_login::login_status(profile).await
}

/// AWS CLI でログアウトする（手元に保存された認証情報を消す）。`profile` が `None` なら既定のプロファイル。
/// 消したトークンを持つクライアントが残らないよう、キャッシュも捨てる。
#[tauri::command]
async fn aws_logout(
    cache: State<'_, ClientCache>,
    cli: State<'_, AwsCli>,
    profile: Option<String>,
) -> Result<(), CommandError> {
    let result = aws_login::logout_profile(profile, &cli).await;
    cache.clear();
    result
}

/// プロファイルのログインの方法（SSO か `aws login` か）。ブラウザでログインする設定でなければ `None`。
#[tauri::command]
async fn profile_login_method(profile: Option<String>) -> Option<LoginMethod> {
    aws_login::profile_login_method(profile).await
}

/// 途中のログインを中止する。
#[tauri::command]
fn cancel_aws_login(cli: State<'_, AwsCli>) {
    cli.cancel();
}

/// 画面に出す文言（エラーの対処方法や保存のダイアログ）の言語を切り替える。
#[tauri::command]
fn set_language(language: Language) {
    i18n::set_language(language);
}

/// 実行結果を、保存のダイアログで選んだファイルに保存する。保存したパスを返す（キャンセルなら None）。
#[tauri::command]
async fn export_result(
    window: WebviewWindow,
    format: ExportFormat,
    file_name: String,
    contents: String,
) -> Result<Option<String>, CommandError> {
    export::save(&window, format, file_name, contents).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ClientCache::default())
        .manage(AwsCli::default())
        .invoke_handler(tauri::generate_handler![
            execute_sql,
            begin_transaction,
            commit_transaction,
            rollback_transaction,
            list_resources,
            list_profiles,
            aws_login,
            cancel_aws_login,
            login_status,
            aws_logout,
            profile_login_method,
            export_result,
            set_language
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // ログイン中にアプリを閉じても、AWS CLI のプロセスを残さない
            if let RunEvent::Exit = event {
                app.state::<AwsCli>().stop();
            }
        });
}
