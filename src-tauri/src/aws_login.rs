//! AWS CLI を呼び出して、ブラウザで AWS にログインする（ログアウトもする）。
//!
//! ログインの手順（ブラウザでの認証や、トークンの保存・削除）は AWS CLI に任せる。
//! CLI が `~/.aws` に保存したトークンを、SDK がそのまま読み込む。

use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::time::{Duration, Instant};

use aws_config::profile::ProfileSet;
use aws_types::os_shim_internal::{Env, Fs};
use serde::Serialize;

use aws_sdk_rdsdata::config::ProvideCredentials;
use aws_smithy_types::error::display::DisplayErrorContext;

use crate::aws_resources::load_profile_set;
use crate::data_api::{CommandError, classify_error, load_sdk_config, non_empty};
use crate::i18n::tr;

/// ブラウザでのログインを待つ時間。これを過ぎたら CLI を止める。
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);
/// ログアウトを待つ時間。手元の認証情報を消すだけなので短い。
const LOGOUT_TIMEOUT: Duration = Duration::from_secs(30);

/// ログインの結果。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LoginOutcome {
    LoggedIn,
    /// 画面の「中止」で止めた。
    Cancelled,
}

/// 実行中の AWS CLI（ログイン・ログアウト）と、ログインの中止の合図。一度に 1 つだけ実行する。
///
/// - ブラウザを閉じてしまうと CLI は待ち続けるため、画面から中止できるようにする
/// - アプリを閉じたときに CLI が残らないよう、プロセスをここに置き、終了の通知（`RunEvent::Exit`）で止める。
///   Tauri は終了するときに `std::process::exit` で抜けるため、drop では止まらない
#[derive(Default)]
pub struct AwsCli {
    cancel: AtomicBool,
    running: Mutex<Option<Child>>,
}

impl AwsCli {
    /// ログインの中止の合図を立てる。CLI を止めるのは、終了を待つループ（`wait`）が合図に気づいたとき（0.5 秒ごとに確かめる）。
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    /// 実行中の CLI があれば止める。アプリを閉じるときに呼ぶ。
    pub fn stop(&self) {
        if let Some(child) = self.running.lock().unwrap().take() {
            kill(child);
        }
    }
}

/// CLI を止め、終わるのを待つ（ゾンビのプロセスを残さないため）。
fn kill(mut child: Child) {
    let _ = child.kill();
    let _ = child.wait();
}

/// ログインの方法。プロファイルの種類で決まる。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LoginMethod {
    /// IAM Identity Center（SSO）。`aws sso login`
    Sso,
    /// AWS マネジメントコンソールの認証情報（`login_session`）。`aws login`
    Console,
}

/// ログインに使う AWS CLI のコマンド。ログイン切れのエラーに添えて画面に渡す（案内の文面と「ログイン」ボタンを出すため）。
/// ログインするときに画面から受け取るのはプロファイル名だけで、方法は `login_profile` が設定から決め直す。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LoginCommand {
    pub method: LoginMethod,
    /// `None` なら既定のプロファイル。
    pub profile: Option<String>,
}

/// ログインかログアウトか。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    Login,
    Logout,
}

impl Action {
    fn label(self) -> &'static str {
        match self {
            Action::Login => tr("ログイン", "log in"),
            Action::Logout => tr("ログアウト", "log out"),
        }
    }
}

impl LoginCommand {
    /// `aws` に渡す引数。
    fn args(&self, action: Action) -> Vec<&str> {
        let mut args = match (self.method, action) {
            (LoginMethod::Sso, Action::Login) => vec!["sso", "login"],
            (LoginMethod::Sso, Action::Logout) => vec!["sso", "logout"],
            (LoginMethod::Console, Action::Login) => vec!["login"],
            (LoginMethod::Console, Action::Logout) => vec!["logout"],
        };
        if let Some(profile) = &self.profile {
            args.extend(["--profile", profile.as_str()]);
        }
        args
    }

    /// ターミナルでログインするときのコマンド。案内の文面に使う。
    pub fn command_line(&self) -> String {
        self.command_line_for(Action::Login)
    }

    fn command_line_for(&self, action: Action) -> String {
        format!("aws {}", self.args(action).join(" "))
    }
}

/// プロファイルの設定から、ログインの方法を決める。ブラウザでログインしない種類（アクセスキーなど）なら `None`。
/// `profile` が `None` なら、SDK と同じく `AWS_PROFILE` か `default` を使う。
fn login_method(set: &ProfileSet, profile: Option<&str>) -> Option<LoginMethod> {
    let p = set.get_profile(profile.unwrap_or(set.selected_profile()))?;
    if p.get("sso_session").is_some() || p.get("sso_start_url").is_some() {
        Some(LoginMethod::Sso)
    } else if p.get("login_session").is_some() {
        Some(LoginMethod::Console)
    } else {
        None
    }
}

/// プロファイルのログイン状態。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LoginStatus {
    LoggedIn,
    LoggedOut,
    /// ブラウザでログインする設定（SSO や `aws login`）ではない。
    NotApplicable,
    /// 設定ファイルや通信のエラーで確かめられなかった。
    Unknown,
}

/// プロファイルのログイン状態を確かめる。SDK と同じ方法で認証情報を読み込み、
/// ログイン切れのエラーになるかで判断する（期限が近ければ、SDK がトークンを更新する）。
pub async fn login_status(profile: Option<String>) -> LoginStatus {
    // Data API の呼び出しと同じく、前後の空白を除き、空なら既定のプロファイルにする
    let profile = non_empty(profile.as_deref());
    let Ok(set) = load_profile_set(&Fs::real(), &Env::real()).await else {
        return LoginStatus::Unknown;
    };
    if login_method(&set, profile.as_deref()).is_none() {
        return LoginStatus::NotApplicable;
    }
    let name = profile.as_deref().unwrap_or(set.selected_profile());
    // 認証の手続きにリージョンが要るため、プロファイルのリージョンを使う
    let region = set
        .get_profile(name)
        .and_then(|p| p.get("region"))
        .unwrap_or("us-east-1")
        .to_string();
    let config = load_sdk_config(profile.as_deref(), &region).await;
    let Some(provider) = config.credentials_provider() else {
        return LoginStatus::Unknown;
    };
    match provider.provide_credentials().await {
        Ok(_) => LoginStatus::LoggedIn,
        Err(e) => {
            let message = format!("{}", DisplayErrorContext(&e));
            if classify_error(None, message, profile.as_deref())
                .login
                .is_some()
            {
                LoginStatus::LoggedOut
            } else {
                LoginStatus::Unknown
            }
        }
    }
}

/// プロファイルのログインの方法（ログアウトの確認の文面に使う）。ブラウザでログインする設定でなければ `None`。
pub async fn profile_login_method(profile: Option<String>) -> Option<LoginMethod> {
    let profile = non_empty(profile.as_deref());
    let set = load_profile_set(&Fs::real(), &Env::real()).await.ok()?;
    login_method(&set, profile.as_deref())
}

/// プロファイルの設定から、ログイン・ログアウトに使うコマンドを決める。
async fn command_for(profile: Option<String>) -> Result<LoginCommand, CommandError> {
    let profile = non_empty(profile.as_deref());
    let set = load_profile_set(&Fs::real(), &Env::real()).await?;
    let Some(method) = login_method(&set, profile.as_deref()) else {
        let name = profile.as_deref().unwrap_or(set.selected_profile());
        return Err(CommandError::other(
            tr(
                format!(
                    "プロファイル「{name}」は、ブラウザでログインする設定（SSO や `aws login`）ではありません。"
                ),
                format!(
                    "The profile \"{name}\" isn't set up for browser login (SSO or `aws login`)."
                ),
            ),
            Some(
                tr(
                    "アクセスキーなどの認証情報は、`aws configure` などで設定してください。",
                    "Set credentials such as access keys with `aws configure` or similar.",
                )
                .to_string(),
            ),
        ));
    };
    Ok(LoginCommand { method, profile })
}

/// プロファイルの設定に合わせて、AWS CLI でログインし、終わるまで待つ。
pub async fn login_profile(
    profile: Option<String>,
    cli: &AwsCli,
) -> Result<LoginOutcome, CommandError> {
    // 前回のログインの中止の合図を消す。設定ファイルを読む前に消す（読んでいる間に押された中止を消さないように）
    cli.cancel.store(false, Ordering::SeqCst);
    let login = command_for(profile).await?;
    let finished = run(&login, Action::Login, cli, LOGIN_TIMEOUT).await?;
    Ok(if finished {
        LoginOutcome::LoggedIn
    } else {
        LoginOutcome::Cancelled
    })
}

/// プロファイルの設定に合わせて、AWS CLI でログアウトする（手元に保存された認証情報を消す）。
/// SSO の `aws sso logout` は、AWS CLI の仕様で、すべての SSO のプロファイルの認証情報を消す。
pub async fn logout_profile(profile: Option<String>, cli: &AwsCli) -> Result<(), CommandError> {
    let login = command_for(profile).await?;
    // ログアウトは中止できないので、false が返るのはアプリを閉じるために止められたときだけ（結果を返す先がない）
    run(&login, Action::Logout, cli, LOGOUT_TIMEOUT).await?;
    Ok(())
}

/// AWS CLI でログインかログアウトをし、終わるまで待つ。終わったら true、中止したら false。
/// 中止できるのはログインだけ。アプリを閉じるために止められた（`AwsCli::stop`）ときも false。
async fn run(
    login: &LoginCommand,
    action: Action,
    cli: &AwsCli,
    timeout: Duration,
) -> Result<bool, CommandError> {
    // 画面から返ってきた値なので、オプションとして解釈される名前は受け付けない
    if login.profile.as_deref().is_some_and(|p| p.starts_with('-')) {
        return Err(failure(
            login,
            action,
            tr(
                "プロファイル名が正しくありません。",
                "The profile name is not valid.",
            )
            .to_string(),
        ));
    }

    let label = action.label();
    let mut command = Command::new(aws_program());
    command
        .args(login.args(action))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // AWS CLI はコンソールのプログラムなので、そのままでは黒い画面が開く
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    // 起動から登録までを 1 つのロックの中で行う。2 つ目を CLI の起動前に弾き、アプリの終了の通知（`stop`）からも漏らさない
    let (stdout, stderr) = {
        let mut running = cli.running.lock().unwrap();
        if running.is_some() {
            // 画面側で一度に 1 つに限っているので、通常は起きない
            return Err(CommandError::other(
                tr(
                    "ほかのログインかログアウトが終わっていません。",
                    "Another login or logout is still in progress.",
                ),
                Some(tr(
                    format!("今の処理が終わってから、もう一度{label}してください。"),
                    format!("Wait for it to finish, then {label} again."),
                )),
            ));
        }
        let mut child = command.spawn().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                CommandError::other(
                    tr("AWS CLI が見つかりませんでした。", "The AWS CLI was not found."),
                    Some(tr(
                        format!("{label}には AWS CLI v2 が必要です。インストールしてから、もう一度お試しください。"),
                        format!("AWS CLI v2 is required to {label}. Install it and try again."),
                    )),
                )
            } else {
                failure(
                    login,
                    action,
                    tr(
                        format!("AWS CLI を起動できませんでした: {e}"),
                        format!("Couldn't start the AWS CLI: {e}"),
                    ),
                )
            }
        })?;
        // 出力を読み続けないと、パイプがいっぱいになって CLI が止まることがある
        let pipes = (
            read_in_background(child.stdout.take()),
            read_in_background(child.stderr.take()),
        );
        *running = Some(child);
        pipes
    };

    // 成功・中止・時間切れのときは出力を待たない。CLI が開いたブラウザなどがパイプを受け継いでいると、
    // 出力が閉じるのはそのプロセスが終わったときになり、いつまでも返らないため
    let cancellable = action == Action::Login;
    let succeeded = match wait(cli, login, action, cancellable, timeout).await? {
        Some(succeeded) => succeeded,
        None => return Ok(false),
    };
    if succeeded {
        return Ok(true);
    }
    // 失敗したときは理由を出したいので、少しだけ出力を待つ
    let stderr = collect(stderr).await;
    let stdout = collect(stdout).await;
    let output = [stderr.trim(), stdout.trim()]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or(tr(
            "AWS CLI がエラーで終了しました。",
            "The AWS CLI exited with an error.",
        ));
    Err(failure(login, action, output.to_string()))
}

/// CLI の終了を待ち、成功したかを返す。中止されたら止めて `None`、時間切れなら止めてエラーにする。
/// アプリを閉じるために止められた（`AwsCli::stop`）ときも `None`。
async fn wait(
    cli: &AwsCli,
    login: &LoginCommand,
    action: Action,
    cancellable: bool,
    timeout: Duration,
) -> Result<Option<bool>, CommandError> {
    let started = Instant::now();
    loop {
        // ロックは確かめる間だけ持つ（待つ間は `stop` が止められるように）
        {
            let mut running = cli.running.lock().unwrap();
            let Some(child) = running.as_mut() else {
                return Ok(None);
            };
            let finished = match child.try_wait() {
                Ok(Some(status)) => Some(Ok(Some(status.success()))),
                Ok(None) if cancellable && cli.cancel.load(Ordering::SeqCst) => Some(Ok(None)),
                Ok(None) if started.elapsed() > timeout => Some(Err(failure(
                    login,
                    action,
                    tr(
                        format!(
                            "{}以内に{}が終わらなかったため、中止しました。",
                            duration_text(timeout),
                            action.label()
                        ),
                        format!(
                            "Stopped because it took longer than {} to {}.",
                            duration_text(timeout),
                            action.label()
                        ),
                    ),
                ))),
                Ok(None) => None,
                Err(e) => Some(Err(failure(
                    login,
                    action,
                    tr(
                        format!("AWS CLI の終了を待てませんでした: {e}"),
                        format!("Couldn't wait for the AWS CLI to exit: {e}"),
                    ),
                ))),
            };
            if let Some(result) = finished {
                // 終わっていれば kill は何もせず、終わるのを待つだけになる
                if let Some(child) = running.take() {
                    kill(child);
                }
                return result;
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

/// 起動する AWS CLI。macOS では、Finder から起動したアプリはシェルの PATH を引き継がない（`/usr/bin` などだけになる）。
/// そのため、PATH で見つからなければ、公式のインストーラーと Homebrew が入れる場所も探す。
fn aws_program() -> std::ffi::OsString {
    // `#[cfg]` ではなく `cfg!` にして、macOS 以外でもコンパイルの確認を受けるようにする
    if cfg!(target_os = "macos")
        && let Some(found) = find_program(
            "aws",
            std::env::var_os("PATH"),
            &["/usr/local/bin", "/opt/homebrew/bin"],
        )
    {
        return found.into_os_string();
    }
    "aws".into()
}

/// `path`（PATH の値）の場所、次に `fallback` の場所の順に、`name` のファイルを探す。
fn find_program(
    name: &str,
    path: Option<std::ffi::OsString>,
    fallback: &[&str],
) -> Option<PathBuf> {
    let dirs = path.map(|p| std::env::split_paths(&p).collect::<Vec<_>>());
    dirs.unwrap_or_default()
        .into_iter()
        .chain(fallback.iter().map(PathBuf::from))
        .map(|dir| dir.join(name))
        .find(|file| file.is_file())
}

/// 「5 分」「30 秒」のような表記（英語なら「5 min」「30 sec」）。
fn duration_text(d: Duration) -> String {
    let secs = d.as_secs();
    if secs >= 60 && secs.is_multiple_of(60) {
        format!("{} {}", secs / 60, tr("分", "min"))
    } else {
        format!("{secs} {}", tr("秒", "sec"))
    }
}

/// 失敗したときに、CLI の出力が閉じるのを待つ時間。
const OUTPUT_WAIT: Duration = Duration::from_secs(2);

/// パイプを別のスレッドで最後まで読む。読み終えたら全文を送る。
fn read_in_background<R: Read + Send + 'static>(pipe: Option<R>) -> Receiver<String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_string(&mut text);
        }
        let _ = sender.send(text);
    });
    receiver
}

/// 読み終えた出力を受け取る。`OUTPUT_WAIT` までに読み終わらなければ空にする。
async fn collect(receiver: Receiver<String>) -> String {
    let started = Instant::now();
    loop {
        match receiver.try_recv() {
            Ok(text) => return text,
            Err(TryRecvError::Disconnected) => return String::new(),
            Err(TryRecvError::Empty) if started.elapsed() > OUTPUT_WAIT => return String::new(),
            Err(TryRecvError::Empty) => tokio::time::sleep(Duration::from_millis(50)).await,
        }
    }
}

fn failure(login: &LoginCommand, action: Action, message: String) -> CommandError {
    let label = action.label();
    let command = login.command_line_for(action);
    CommandError::other(
        message,
        Some(tr(
            format!(
                "{label}できませんでした。ターミナルで `{command}` を実行して{label}することもできます。"
            ),
            format!("Couldn't {label}. You can also run `{command}` in a terminal to {label}."),
        )),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_command_line() {
        let sso = LoginCommand {
            method: LoginMethod::Sso,
            profile: Some("dev".into()),
        };
        assert_eq!(sso.command_line(), "aws sso login --profile dev");
        let console = LoginCommand {
            method: LoginMethod::Console,
            profile: None,
        };
        assert_eq!(console.command_line(), "aws login");
        // ログアウト（SSO は AWS CLI の仕様で、すべての SSO のプロファイルが対象になる）
        assert_eq!(
            sso.command_line_for(Action::Logout),
            "aws sso logout --profile dev"
        );
        assert_eq!(console.command_line_for(Action::Logout), "aws logout");
    }

    #[test]
    fn formats_duration() {
        assert_eq!(duration_text(LOGIN_TIMEOUT), "5 分");
        assert_eq!(duration_text(LOGOUT_TIMEOUT), "30 秒");
    }

    #[tokio::test]
    async fn chooses_method_from_profile() {
        let fs = Fs::from_slice(&[(
            "/aws/config",
            "[default]\nlogin_session = arn:aws:iam::0:user/a\n\n\
             [profile sso]\nsso_session = corp\n\n\
             [sso-session corp]\nsso_region = us-east-1\n\n\
             [profile legacy]\nsso_start_url = https://example.awsapps.com/start\n\n\
             [profile keys]\nregion = us-east-1\n",
        )]);
        let env = Env::from_slice(&[("AWS_CONFIG_FILE", "/aws/config")]);
        let set = load_profile_set(&fs, &env).await.unwrap();
        assert_eq!(login_method(&set, None), Some(LoginMethod::Console));
        assert_eq!(login_method(&set, Some("sso")), Some(LoginMethod::Sso));
        assert_eq!(login_method(&set, Some("legacy")), Some(LoginMethod::Sso));
        assert_eq!(login_method(&set, Some("keys")), None);
        assert_eq!(login_method(&set, Some("missing")), None);
    }

    #[test]
    fn finds_program_in_path_then_fallback() {
        let root = std::env::temp_dir().join(format!("find-program-{}", std::process::id()));
        let (in_path, fallback) = (root.join("path"), root.join("fallback"));
        for dir in [&in_path, &fallback] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("aws"), "").unwrap();
        }
        let fallback_dir = fallback.to_str().unwrap();
        let path = std::env::join_paths([&in_path]).unwrap();
        // PATH にあれば、そちらを使う
        assert_eq!(
            find_program("aws", Some(path), &[fallback_dir]),
            Some(in_path.join("aws"))
        );
        // PATH になければ、予備の場所を探す（Finder から起動した macOS のアプリ）
        let empty = std::env::join_paths([root.join("missing")]).unwrap();
        assert_eq!(
            find_program("aws", Some(empty), &[fallback_dir]),
            Some(fallback.join("aws"))
        );
        assert_eq!(find_program("aws", None, &[]), None);
        // ディレクトリは実行するファイルとみなさない
        assert_eq!(find_program("path", None, &[root.to_str().unwrap()]), None);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[tokio::test]
    async fn rejects_option_like_profile() {
        let login = LoginCommand {
            method: LoginMethod::Console,
            profile: Some("--endpoint-url".into()),
        };
        for action in [Action::Login, Action::Logout] {
            let err = run(&login, action, &AwsCli::default(), LOGIN_TIMEOUT)
                .await
                .expect_err("should fail");
            assert!(err.message.contains("プロファイル名"));
        }
    }
}
