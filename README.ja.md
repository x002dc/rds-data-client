# RDS Data Client

[English](README.md) | **日本語**

[RDS Data API](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/data-api.html) で Amazon Aurora につなぐ、デスクトップの SQL クライアントです。
AWS の認証情報を使って HTTPS で SQL を送るので、VPN、踏み台サーバー、DB のポートの開放は要りません。

AWS のコンソールにも[クエリエディタ](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/query-editor.html)があります。このアプリは、デスクトップのクライアントを使いたい人に向けたものです。複数のクラスターをタブで開いておき、結果をその場で編集でき、危険な SQL は実行する前に確認します。

![メイン画面: 接続先のツリー、SQL エディタ、編集できる結果の表](docs/images/main.png)

> [!NOTE]
> 非公式のツールです。Amazon Web Services とは関係がなく、承認も受けていません。
> まだ初期の段階（0.x）なので、機能や保存データの形式が変わることがあります。

## 主な機能

- **Aurora MySQL と Aurora PostgreSQL に対応**：データベース、スキーマ、テーブル、ビュー、関数、プロシージャをツリーでたどれます
- **SQL エディタ**：タブ、テーブル名とカラム名の補完、整形、実行履歴、お気に入り
- **結果の編集**：単純な `SELECT` の結果で行の変更・追加・削除ができます。組み立てた SQL を確かめてから実行します
- **書き出し**：結果を CSV や JSON で保存したり、行をコピーして表計算ソフトに貼り付けたりできます
- **トランザクション**：`BEGIN` / `COMMIT` / `ROLLBACK`。`COMMIT` の結果が分からないときは、次にすることを案内します
- **誤操作の防止**：`DROP`、`TRUNCATE`、`WHERE` のない `UPDATE` / `DELETE` の前に確認します。「本番環境」にした接続先では、変更する可能性のある文すべてで確認します
- **AWS へのログイン**：AWS のプロファイルを使い、アプリから `aws sso login` か `aws login` を始められます
- 日本語と英語、ライトとダークの表示

![WHERE のない DELETE を実行する前の確認](docs/images/confirm.png)

それぞれの詳しい動きは[機能の詳細](docs/features.ja.md)にあります。

## 必要なもの

- [Data API を有効にした](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/data-api.enabling.html) Aurora クラスター（[対応するリージョンとエンジンのバージョン](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/Concepts.Aurora_Fea_Regions_DB-eng.Feature.Data_API.html)）
- [AWS Secrets Manager に保存した](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/data-api.access.html#data-api.secrets) DB の認証情報
- パソコンの AWS 認証情報（`aws configure`、`aws sso login`、`aws login` など）
- AWS CLI v2（アプリからログイン・ログアウトするときだけ）

Windows で開発と確認をしています。macOS 版は**試験版**です。Apple シリコンの Mac 1 台で、起動、AWS への接続、SQL の実行を確かめましたが、Intel の Mac ではまだ確かめていません。Linux では確かめていません。

## インストール

### Windows

1. [Releases](https://github.com/x002dc/rds-data-client/releases) から、名前が `-setup.exe` で終わるファイルをダウンロードして実行します。
2. インストーラーにはコード署名がないため、「Windows によって PC が保護されました」と出ることがあります。上のページからダウンロードしたファイルなら、「詳細情報」を押し、「実行」を選びます。

### macOS（試験版）

1. [Releases](https://github.com/x002dc/rds-data-client/releases) から、名前が `.dmg` で終わるファイルをダウンロードして開き、「RDS Data Client」を「アプリケーション」フォルダーにドラッグします。Apple シリコンと Intel で同じファイルです。
2. Apple の公証を受けていないため、初めて開くときに macOS が止めます。上のページからダウンロードしたファイルなら、警告を閉じ、「システム設定」→「プライバシーとセキュリティ」の下のほうにある「このまま開く」を押します。

うまく動かないときは、[Issues](https://github.com/x002dc/rds-data-client/issues) で教えてください。

### ソースからビルドする

次のものが必要です。

- 使っている OS の [Tauri の前提ツール](https://tauri.app/start/prerequisites/)
- Rust 1.94.1 以上
- Node.js 22（22.12 以上）、24、または 26 以上

```sh
git clone https://github.com/x002dc/rds-data-client.git
cd rds-data-client
npm install
npm run tauri build
```

インストーラーは `src-tauri/target/release/bundle/` にできます。

## 使い始める

1. 左の接続先の一覧の「＋」を押します。
2. AWS プロファイルを選び、リージョンを入力します。
3. 「クラスターとシークレットを取得」を押し、クラスターとシークレットを選びます。ARN を直接入力し、DB エンジンを自分で選ぶこともできます。
4. 「接続テスト」で確かめます。本番の DB なら「本番環境」にチェックを入れて、保存します。
5. 接続先を右クリックして「新しいタブで開く」を選び、エディタの上でデータベースを選びます。SQL を書いて Ctrl+Enter（macOS は Cmd+Enter）で実行します。

### IAM の権限

SQL の実行に最低限必要なポリシーです。

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "rds-data:ExecuteStatement",
        "rds-data:BeginTransaction",
        "rds-data:CommitTransaction",
        "rds-data:RollbackTransaction"
      ],
      "Resource": "arn:aws:rds:REGION:ACCOUNT_ID:cluster:CLUSTER_NAME"
    },
    {
      "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "SECRET_ARN"
    }
  ]
}
```

クラスターとシークレットを一覧から選ぶには、`rds:DescribeDBClusters` と `secretsmanager:ListSecrets` も許可します。なくても、ARN を直接入力すれば使えます。

シークレットを既定の `aws/secretsmanager` ではなく独自の KMS キーで暗号化しているときは、そのキーの `kms:Decrypt` も必要です。

## セキュリティとプライバシー

- AWS の認証情報はアプリの Rust 側だけが扱い、画面側には渡しません。アプリ独自には保存しません。ログインのトークンは AWS CLI と同じ `~/.aws` にあり、AWS SDK が更新することがあります。
- アプリ自身の通信先は AWS だけです。利用状況の送信も、更新の確認もしません。Windows で画面の表示に使う Microsoft Edge WebView2 は、[診断データ](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy)を Microsoft に送ることがあります。
- **次のものはパソコンに平文で保存します**：接続先の設定（ARN を含む）、タブの SQL、実行履歴、お気に入り。SQL には個人情報が含まれることがあるので、要らなくなったタブは閉じ、履歴は消してください。結果は、書き出さない限り保存しません。
- Windows での保存先は `%LOCALAPPDATA%\com.x002dc.rdsdataclient` です。すべて消すには、アプリを終了してこのフォルダーを削除します。macOS での保存先は、まだ確かめていません。
- 確認は誤操作を減らすためのもので、すべてを防げるわけではありません。たとえば、データを変更する関数を `SELECT` から呼んでも検出できません。読むだけのときは、読み取り専用の DB ユーザーを使ってください。
- 脆弱性の報告方法は [SECURITY.md](SECURITY.md)（英語）にあります。公開の Issue には書かないでください。

## 制約

Data API による制約です。

- 1 回の応答は 1 MiB まで。大きな結果は `LIMIT` を付けるか、列を減らしてください
- 1 文は 45 秒で時間切れになり、打ち切られます。`ALTER TABLE` などの DDL は例外です。途中で止まると[データ構造が壊れるおそれがある](https://docs.aws.amazon.com/rdsdataservice/latest/APIReference/API_ExecuteStatement.html)ため、DB 側で処理を続けさせます。その場合も時間切れのエラーは出るので、もう一度実行せず、終わったことを確かめてください
- ライターインスタンスだけに対応し、T 系のインスタンスクラスには対応していません
- PostgreSQL の `TIMESTAMPTZ` の値は、常に UTC で表示されます

そのほかの制約は、AWS のドキュメントの[制約](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/data-api.limitations.html)と[タイムアウト](https://docs.aws.amazon.com/ja_jp/AmazonRDS/latest/AuroraUserGuide/data-api-timeouts.html)にあります。

## 質問・不具合の報告と開発への参加

質問と不具合の報告は、このリポジトリの GitHub Issues にお願いします。公開したくない ARN、SQL、データは消してから書いてください。

開発環境、テスト、コードの構成は [CONTRIBUTING.md](CONTRIBUTING.md)（英語）にあります。

## ライセンス

Copyright 2026 x002dc

[Apache License 2.0](LICENSE) で公開しています。無保証で、現状のまま提供します。Releases のインストーラーには、含まれるライブラリのライセンスをまとめた `THIRD-PARTY-NOTICES.txt` も入っています。

Amazon Web Services、AWS、Amazon Aurora、Amazon RDS は、Amazon.com, Inc. またはその関連会社の商標です。
