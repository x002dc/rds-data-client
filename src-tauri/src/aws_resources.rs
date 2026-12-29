//! 接続設定で選べるように、AWS プロファイル、RDS のクラスター、Secrets Manager のシークレットを一覧する。
//!
//! 取得するのは名前や ARN などの情報だけで、シークレットの値は読まない。
//! 認証情報は Rust 側だけが扱い、画面には渡さない。

use std::future::Future;
use std::time::Duration;

use aws_config::SdkConfig;
use aws_config::profile::ProfileSet;
use aws_runtime::env_config::file::EnvConfigFiles;
use aws_sdk_rds::types::{DbCluster, Filter};
use aws_sdk_secretsmanager::types::SecretListEntry;
use aws_smithy_types::error::display::DisplayErrorContext;
use aws_smithy_types::error::metadata::ProvideErrorMetadata;
use aws_types::os_shim_internal::{Env, Fs};
use serde::Serialize;

use crate::data_api::{
    CommandError, ErrorKind, check_region, classify_error, error_message, load_sdk_config,
    non_empty,
};
use crate::i18n::tr;

/// 一覧の取得全体（ページ送りとリトライを含む）にかける時間の上限。
const LIST_TIMEOUT: Duration = Duration::from_secs(90);

/// Data API を使える Aurora のエンジン。
const AURORA_ENGINES: [&str; 2] = ["aurora-mysql", "aurora-postgresql"];

/// 一覧で返す件数の上限。これを超えるアカウントでは、取得を打ち切って ARN の直接入力を案内する。
const MAX_ITEMS: usize = 1000;

/// 一覧の取得結果。`truncated` が true なら上限で打ち切った。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListResult<T> {
    pub items: Vec<T>,
    pub truncated: bool,
}

impl<T> ListResult<T> {
    fn new() -> Self {
        Self {
            items: Vec::new(),
            truncated: false,
        }
    }

    /// ページの中身を足す。上限に達したら false を返し、それ以上は取得しない。
    fn extend(&mut self, page: impl IntoIterator<Item = T>) -> bool {
        for item in page {
            if self.items.len() >= MAX_ITEMS {
                self.truncated = true;
                return false;
            }
            self.items.push(item);
        }
        true
    }
}

/// 一覧に表示するクラスターの情報。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClusterSummary {
    pub identifier: String,
    pub arn: String,
    /// `aurora-mysql` または `aurora-postgresql`。
    pub engine: String,
    pub engine_version: Option<String>,
    pub status: Option<String>,
    /// Data API（HTTP エンドポイント）が有効か。
    pub data_api_enabled: bool,
    /// RDS が管理するマスターユーザーのシークレット ARN（使っていれば）。
    pub master_user_secret_arn: Option<String>,
}

/// 一覧に表示するシークレットの情報。値は含まない。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretSummary {
    pub name: String,
    pub arn: String,
    pub description: Option<String>,
}

/// クラスターとシークレットのどちらか一方の取得結果。片方だけ失敗しても、もう片方は使える。
#[derive(Debug, Serialize)]
#[serde(tag = "status", content = "value", rename_all = "camelCase")]
pub enum Fetched<T> {
    Ok(ListResult<T>),
    Error(CommandError),
}

/// 接続設定で選べるクラスターとシークレット。
#[derive(Debug, Serialize)]
pub struct ResourceLists {
    pub clusters: Fetched<ClusterSummary>,
    pub secrets: Fetched<SecretSummary>,
}

/// 一覧に表示する AWS プロファイル。認証情報は含まない。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSummary {
    pub name: String,
    /// プロファイルに設定されたリージョン（`region`）。
    pub region: Option<String>,
}

/// `~/.aws/config` と `~/.aws/credentials` に定義されたプロファイルを、名前の順に返す。
///
/// ファイルの場所や書き方（`AWS_CONFIG_FILE` などの環境変数、`[profile name]` と `[name]` の違い）は
/// SDK と同じ規則で読む。`[sso-session ...]` などのプロファイルではない設定は含めない。
/// ファイルがなければ空の一覧を返す。
pub async fn list_profiles() -> Result<Vec<ProfileSummary>, CommandError> {
    load_profiles(&Fs::real(), &Env::real()).await
}

async fn load_profiles(fs: &Fs, env: &Env) -> Result<Vec<ProfileSummary>, CommandError> {
    Ok(summarize_profiles(&load_profile_set(fs, env).await?))
}

/// AWS の設定ファイルを、SDK と同じ規則で読む。
pub(crate) async fn load_profile_set(fs: &Fs, env: &Env) -> Result<ProfileSet, CommandError> {
    aws_config::profile::load(fs, env, &EnvConfigFiles::default(), None)
        .await
        .map_err(|e| {
            CommandError::other(
                format!("{}", DisplayErrorContext(e)),
                Some(
                    tr(
                        "AWS の設定ファイル（~/.aws/config）を読み込めませんでした。書き方を確認するか、プロファイル名を直接入力してください。",
                        "Couldn't read the AWS config file (~/.aws/config). Check its syntax, or enter the profile name directly.",
                    )
                    .to_string(),
                ),
            )
        })
}

fn summarize_profiles(set: &ProfileSet) -> Vec<ProfileSummary> {
    let mut profiles: Vec<ProfileSummary> = set
        .profiles()
        .filter_map(|name| set.get_profile(name))
        .map(|p| ProfileSummary {
            name: p.name().to_string(),
            region: non_empty(p.get("region")),
        })
        .collect();
    profiles.sort_by(|a, b| a.name.cmp(&b.name));
    profiles
}

fn list_error<E>(err: E, profile: Option<&str>, permission: &str) -> CommandError
where
    E: std::error::Error + ProvideErrorMetadata,
{
    let code = err.code().map(str::to_string);
    with_permission_hint(
        classify_error(code.as_deref(), error_message(&err), profile),
        permission,
    )
}

/// 権限不足なら、必要な IAM のアクションを案内する。
fn with_permission_hint(mut err: CommandError, permission: &str) -> CommandError {
    let denied = matches!(
        err.code.as_deref(),
        Some("AccessDenied" | "AccessDeniedException" | "UnauthorizedOperation")
    );
    if err.kind == ErrorKind::Other && denied {
        err.hint = Some(tr(
            format!(
                "一覧を取得する権限がありません。IAM ロールに `{permission}` を許可するか、ARN を直接入力してください。"
            ),
            format!(
                "You don't have permission to get the list. Allow `{permission}` for the IAM role, or enter the ARN directly."
            ),
        ));
    }
    err
}

fn to_cluster_summary(cluster: &DbCluster) -> Option<ClusterSummary> {
    Some(ClusterSummary {
        identifier: cluster.db_cluster_identifier()?.to_string(),
        arn: cluster.db_cluster_arn()?.to_string(),
        engine: cluster.engine().unwrap_or_default().to_string(),
        engine_version: cluster.engine_version().map(str::to_string),
        status: cluster.status().map(str::to_string),
        data_api_enabled: cluster.http_endpoint_enabled().unwrap_or(false),
        master_user_secret_arn: cluster
            .master_user_secret()
            .and_then(|s| s.secret_arn())
            .map(str::to_string),
    })
}

fn to_secret_summary(secret: &SecretListEntry) -> Option<SecretSummary> {
    Some(SecretSummary {
        name: secret.name()?.to_string(),
        arn: secret.arn()?.to_string(),
        description: non_empty(secret.description()),
    })
}

/// 指定したプロファイルとリージョンのクラスターとシークレットを取得する。
/// AWS の設定（認証情報の解決）は 1 回だけ読み込み、2 つの一覧は並行して取得する。
pub async fn list_resources(profile: Option<String>, region: &str) -> ResourceLists {
    if let Err(err) = check_region(region) {
        return ResourceLists {
            clusters: Fetched::Error(err.clone()),
            secrets: Fetched::Error(err),
        };
    }
    let profile = non_empty(profile.as_deref());
    let config = load_sdk_config(profile.as_deref(), region).await;
    let (clusters, secrets) = tokio::join!(
        with_timeout(list_clusters(&config, profile.as_deref())),
        with_timeout(list_secrets(&config, profile.as_deref())),
    );
    ResourceLists { clusters, secrets }
}

/// 取得が長引いても待ち続けないよう、時間の上限で打ち切る。
async fn with_timeout<T>(
    list: impl Future<Output = Result<ListResult<T>, CommandError>>,
) -> Fetched<T> {
    match tokio::time::timeout(LIST_TIMEOUT, list).await {
        Ok(Ok(list)) => Fetched::Ok(list),
        Ok(Err(err)) => Fetched::Error(err),
        Err(_) => Fetched::Error(timeout_error()),
    }
}

fn timeout_error() -> CommandError {
    let secs = LIST_TIMEOUT.as_secs();
    CommandError::other(
        tr(
            format!("{secs} 秒以内に取得できませんでした。"),
            format!("Couldn't get the list within {secs} seconds."),
        ),
        Some(
            tr(
                "件数が多いか、通信が不安定な可能性があります。ARN を直接入力してください。",
                "There may be too many items, or the connection may be unstable. Enter the ARN directly.",
            )
            .to_string(),
        ),
    )
}

/// Aurora クラスターを、識別子の順に返す。
async fn list_clusters(
    config: &SdkConfig,
    profile: Option<&str>,
) -> Result<ListResult<ClusterSummary>, CommandError> {
    let client = aws_sdk_rds::Client::new(config);
    let engines = Filter::builder()
        .name("engine")
        .set_values(Some(AURORA_ENGINES.map(str::to_string).to_vec()))
        .build();
    let mut pages = client
        .describe_db_clusters()
        .filters(engines)
        .into_paginator()
        .send();

    let mut clusters = ListResult::new();
    while let Some(page) = pages.next().await {
        let page = page.map_err(|e| list_error(e, profile, "rds:DescribeDBClusters"))?;
        if !clusters.extend(page.db_clusters().iter().filter_map(to_cluster_summary)) {
            break;
        }
    }
    clusters
        .items
        .sort_by(|a, b| a.identifier.cmp(&b.identifier));
    Ok(clusters)
}

/// シークレットを、名前の順に返す。
async fn list_secrets(
    config: &SdkConfig,
    profile: Option<&str>,
) -> Result<ListResult<SecretSummary>, CommandError> {
    let client = aws_sdk_secretsmanager::Client::new(config);
    let mut pages = client
        .list_secrets()
        .max_results(100)
        .into_paginator()
        .send();

    let mut secrets = ListResult::new();
    while let Some(page) = pages.next().await {
        let page = page.map_err(|e| list_error(e, profile, "secretsmanager:ListSecrets"))?;
        if !secrets.extend(page.secret_list().iter().filter_map(to_secret_summary)) {
            break;
        }
    }
    secrets.items.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(secrets)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_sdk_rds::types::MasterUserSecret;

    #[tokio::test]
    async fn lists_profiles_from_config_and_credentials() {
        let fs = Fs::from_slice(&[
            (
                "/aws/config",
                "[default]\nregion = ap-northeast-1\n\n\
                 [profile stg]\nsso_session = corp\nregion = us-east-1\n\n\
                 [sso-session corp]\nsso_region = ap-northeast-1\n\n\
                 [profile no-region]\noutput = json\n",
            ),
            (
                "/aws/credentials",
                "[keys]\naws_access_key_id = AKIA\naws_secret_access_key = secret\n",
            ),
        ]);
        let env = Env::from_slice(&[
            ("AWS_CONFIG_FILE", "/aws/config"),
            ("AWS_SHARED_CREDENTIALS_FILE", "/aws/credentials"),
        ]);
        let profiles = load_profiles(&fs, &env).await.unwrap();
        let summary: Vec<(&str, Option<&str>)> = profiles
            .iter()
            .map(|p| (p.name.as_str(), p.region.as_deref()))
            .collect();
        // sso-session はプロファイルではないので含めない。名前の順に並べる
        assert_eq!(
            summary,
            vec![
                ("default", Some("ap-northeast-1")),
                ("keys", None),
                ("no-region", None),
                ("stg", Some("us-east-1")),
            ]
        );
        // 認証情報は返さない
        let json = serde_json::to_string(&profiles).unwrap();
        assert!(!json.contains("secret"));
    }

    #[tokio::test]
    async fn reports_broken_config_with_hint() {
        // セクションより前に設定がある書き方は、SDK がエラーにする
        let fs = Fs::from_slice(&[("/aws/config", "region = us-east-1\n[default]\n")]);
        let env = Env::from_slice(&[
            ("AWS_CONFIG_FILE", "/aws/config"),
            ("AWS_SHARED_CREDENTIALS_FILE", "/aws/credentials"),
        ]);
        let err = load_profiles(&fs, &env).await.unwrap_err();
        assert_eq!(err.kind, ErrorKind::Other);
        assert!(err.hint.unwrap().contains("プロファイル名を直接入力"));
    }

    #[tokio::test]
    async fn returns_empty_profiles_without_files() {
        let env = Env::from_slice(&[
            ("AWS_CONFIG_FILE", "/aws/config"),
            ("AWS_SHARED_CREDENTIALS_FILE", "/aws/credentials"),
        ]);
        let profiles = load_profiles(&Fs::from_slice(&[]), &env).await.unwrap();
        assert!(profiles.is_empty());
    }

    #[test]
    fn summarizes_cluster() {
        let cluster = DbCluster::builder()
            .db_cluster_identifier("app-db")
            .db_cluster_arn("arn:aws:rds:ap-northeast-1:123456789012:cluster:app-db")
            .engine("aurora-postgresql")
            .engine_version("16.4")
            .status("available")
            .http_endpoint_enabled(true)
            .master_user_secret(
                MasterUserSecret::builder()
                    .secret_arn(
                        "arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:rds!cluster-x",
                    )
                    .build(),
            )
            .build();
        let summary = to_cluster_summary(&cluster).unwrap();
        assert_eq!(summary.identifier, "app-db");
        assert_eq!(summary.engine, "aurora-postgresql");
        assert!(summary.data_api_enabled);
        assert!(
            summary
                .master_user_secret_arn
                .unwrap()
                .ends_with("rds!cluster-x")
        );
    }

    #[test]
    fn cluster_without_data_api_flag_is_disabled() {
        let cluster = DbCluster::builder()
            .db_cluster_identifier("old")
            .db_cluster_arn("arn:aws:rds:ap-northeast-1:123456789012:cluster:old")
            .engine("aurora-mysql")
            .build();
        let summary = to_cluster_summary(&cluster).unwrap();
        assert!(!summary.data_api_enabled);
        assert!(summary.master_user_secret_arn.is_none());
        // ARN がないものは選べないので一覧から外す
        assert!(
            to_cluster_summary(&DbCluster::builder().db_cluster_identifier("x").build()).is_none()
        );
    }

    #[test]
    fn summarizes_secret_without_value() {
        let secret = SecretListEntry::builder()
            .name("app/db")
            .arn("arn:aws:secretsmanager:ap-northeast-1:123456789012:secret:app/db-AbCdEf")
            .description("  ")
            .build();
        let summary = to_secret_summary(&secret).unwrap();
        assert_eq!(summary.name, "app/db");
        assert!(summary.description.is_none());
    }

    #[test]
    fn stops_at_max_items() {
        let mut list = ListResult::new();
        assert!(list.extend(0..MAX_ITEMS));
        assert!(!list.truncated);
        // ちょうど上限なら、次のページに 1 件でもあれば打ち切る
        assert!(!list.extend(0..1));
        assert!(list.truncated);
        assert_eq!(list.items.len(), MAX_ITEMS);
    }

    #[test]
    fn serializes_each_list_with_status() {
        let lists = ResourceLists {
            clusters: Fetched::Ok(ListResult {
                items: Vec::new(),
                truncated: false,
            }),
            secrets: Fetched::Error(timeout_error()),
        };
        let json = serde_json::to_value(&lists).unwrap();
        assert_eq!(json["clusters"]["status"], "ok");
        assert_eq!(json["clusters"]["value"]["truncated"], false);
        assert_eq!(json["secrets"]["status"], "error");
        assert_eq!(json["secrets"]["value"]["kind"], "other");
    }

    #[test]
    fn adds_permission_hint_on_access_denied() {
        let err = classify_error(Some("AccessDenied"), "not authorized".into(), None);
        let err = with_permission_hint(err, "rds:DescribeDBClusters");
        assert!(err.hint.unwrap().contains("rds:DescribeDBClusters"));

        // SSO 切れの案内は上書きしない
        let err = classify_error(None, "the SSO session has expired".into(), Some("dev"));
        let err = with_permission_hint(err, "rds:DescribeDBClusters");
        assert!(err.hint.unwrap().contains("aws sso login --profile dev"));
    }
}
