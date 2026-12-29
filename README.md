# RDS Data Client

**English** | [日本語](README.ja.md)

A desktop SQL client for Amazon Aurora that connects through the [RDS Data API](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.html).
Queries go over HTTPS using your AWS credentials, so you don't need a VPN, a bastion host or an open database port.

AWS also has a [query editor](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/query-editor.html) in its console. This app is for people who prefer a desktop client: keep several clusters open in tabs, edit results in place, and get a confirmation before risky SQL runs.

![Main window: connection tree, SQL editor and an editable result table](docs/images/main.png)

> [!NOTE]
> This is an unofficial tool. It is not affiliated with or endorsed by Amazon Web Services.
> It is at an early stage (0.x), so features and saved data formats may change.

## Features

- **Aurora MySQL and Aurora PostgreSQL**: browse databases, schemas, tables, views, functions and procedures in a tree
- **SQL editor**: tabs, table and column completion, formatting, run history and favorites
- **Editable results**: change, add and delete rows of a simple `SELECT`, and review the generated SQL before it runs
- **Export**: save results as CSV or JSON, or copy rows into a spreadsheet
- **Transactions**: `BEGIN` / `COMMIT` / `ROLLBACK`, with clear guidance when the result of a `COMMIT` is unknown
- **Guards against mistakes**: asks before `DROP`, `TRUNCATE`, and `UPDATE` / `DELETE` without `WHERE`. For connections marked as production, it asks before any statement that may make changes
- **AWS login built in**: uses your AWS profiles, and can start `aws sso login` or `aws login` from the app
- English and Japanese, light and dark themes

![Confirmation before running DELETE without WHERE](docs/images/confirm.png)

See [Features in detail](docs/features.md) for how each feature behaves.

## Requirements

- An Aurora cluster with the [Data API enabled](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.enabling.html), in a [supported Region and engine version](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Concepts.Aurora_Fea_Regions_DB-eng.Feature.Data_API.html)
- The database credentials [stored in AWS Secrets Manager](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.access.html#data-api.secrets)
- AWS credentials on your computer (for example from `aws configure`, `aws sso login` or `aws login`)
- AWS CLI v2, only if you want to log in and out from the app

The app is developed and tested on Windows. The macOS version is a **preview**: starting the app, connecting to AWS and running SQL were checked on one Apple silicon Mac, but Intel Macs have not been tested yet. Linux is untested.

## Installation

### Windows

1. Download the file ending in `-setup.exe` from [Releases](https://github.com/x002dc/rds-data-client/releases) and run it.
2. The installer is not code-signed, so Windows may show "Windows protected your PC". If you downloaded the file from the page above, choose **More info**, then **Run anyway**.

### macOS (preview)

1. Download the file ending in `.dmg` from [Releases](https://github.com/x002dc/rds-data-client/releases), open it, and drag **RDS Data Client** to the **Applications** folder. The same file is for both Apple silicon and Intel.
2. The app is not notarized by Apple, so macOS blocks it the first time you open it. If you downloaded the file from the page above, close the warning, open **System Settings** > **Privacy & Security**, and choose **Open Anyway** near the bottom.

If something doesn't work, please [report it](https://github.com/x002dc/rds-data-client/issues).

### Build from source

You need:

- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS
- Rust 1.94.1 or later
- Node.js 22 (22.12 or later), 24, or 26 or later

```sh
git clone https://github.com/x002dc/rds-data-client.git
cd rds-data-client
npm install
npm run tauri build
```

The installers are created under `src-tauri/target/release/bundle/`.

## Getting started

1. Click **+** in the connection list on the left.
2. Choose an AWS profile and enter the region.
3. Click **Get clusters and secrets**, then choose a cluster and a secret. You can also enter the ARNs directly and choose the DB engine yourself.
4. Click **Test connection**. If it's a production database, check **Production**. Then save.
5. Right-click the connection and choose **Open in new tab**, choose a database above the editor, write some SQL, and press Ctrl+Enter (Cmd+Enter on macOS).

### IAM permissions

The minimum policy for running SQL:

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

To choose clusters and secrets from a list, also allow `rds:DescribeDBClusters` and `secretsmanager:ListSecrets`. Without them, you can enter the ARNs directly.

If the secret is encrypted with your own KMS key instead of the default `aws/secretsmanager` key, `kms:Decrypt` on that key is needed too.

## Security and privacy

- AWS credentials are handled only by the Rust side of the app and are never passed to the UI. The app keeps no copy of its own. As with the AWS CLI, login tokens stay in `~/.aws`, where the AWS SDK may refresh them.
- The app's own code connects only to AWS. It has no telemetry and no update check. On Windows, the UI runs on Microsoft Edge WebView2, which may send [diagnostic data](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy) to Microsoft.
- **The following are stored on your computer in plain text**: connection settings (including ARNs), the SQL in your tabs, the run history and your favorites. SQL can contain personal data, so close tabs and clear the history when you no longer need them. Query results are not stored unless you export them.
- On Windows, this data is in `%LOCALAPPDATA%\com.x002dc.rdsdataclient`. To delete all of it, close the app and delete that folder. The location on macOS has not been confirmed yet.
- The confirmations help prevent mistakes, but they can't catch everything. For example, a `SELECT` that calls a function that changes data is not detected. When you only need to read data, use a database user with read-only privileges.
- To report a vulnerability, see [SECURITY.md](SECURITY.md). Please don't open a public issue.

## Limitations

These come from the Data API:

- A response can be up to 1 MiB. Use `LIMIT` or select fewer columns for large results.
- A statement times out after 45 seconds and is cancelled. DDL such as `ALTER TABLE` is the exception: because stopping it partway [can corrupt data structures](https://docs.aws.amazon.com/rdsdataservice/latest/APIReference/API_ExecuteStatement.html), the app lets it continue in the database. You still get a timeout error, so check that it has finished instead of running it again.
- Only writer instances are supported, and T instance classes are not.
- PostgreSQL `TIMESTAMPTZ` values are always shown in UTC.

See the AWS documentation for [other limitations](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api.limitations.html) and [timeouts](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/data-api-timeouts.html).

## Support and contributing

Report bugs and ask questions in this repository's GitHub Issues. Remove ARNs, SQL and data that you don't want to make public.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up, test and find your way around the code.

## License

Copyright 2026 x002dc

Licensed under the [Apache License 2.0](LICENSE). The software is provided "as is", without warranty of any kind. The installer from Releases also installs `THIRD-PARTY-NOTICES.txt`, which lists the licenses of the libraries it includes.

Amazon Web Services, AWS, Amazon Aurora and Amazon RDS are trademarks of Amazon.com, Inc. or its affiliates.
