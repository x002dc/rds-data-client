# Changelog

Notable changes to this project are listed here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-29

The first public version, for Windows and macOS (preview).

### Added

- Connections to Aurora MySQL and Aurora PostgreSQL through the RDS Data API, with clusters and secrets chosen from filterable lists
- AWS login and logout from the app (`aws sso login` and `aws login`)
- A tree of databases, schemas, tables, views, functions and procedures, with their definitions
- A SQL editor with tabs, completion, formatting, run history and favorites
- Editing of simple `SELECT` results, with a review of the generated SQL before it runs
- Export to CSV and JSON, and copying of rows
- Transactions with `BEGIN`, `COMMIT` and `ROLLBACK`
- Confirmations before dangerous SQL, and before any statement that may make changes in production
- DDL that keeps running in the database after the Data API times out, so that it isn't stopped partway
- English and Japanese, light and dark themes

See [Features in detail](docs/features.md) and [Limitations](README.md#limitations).
