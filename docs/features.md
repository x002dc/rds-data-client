# Features in detail

**English** | [日本語](features.ja.md)

- [Connections](#connections)
- [AWS login](#aws-login)
- [Connection tree](#connection-tree)
- [Tabs](#tabs)
- [Running SQL](#running-sql)
- [Confirmations](#confirmations)
- [Transactions](#transactions)
- [Editor](#editor)
- [Results](#results)
- [Editing results](#editing-results)
- [History](#history)
- [Favorites](#favorites)
- [Settings](#settings)

## Connections

A connection has a name, AWS profile, region, cluster ARN, secret ARN, DB engine and a production flag. Add one with **+** in the tree; edit or delete it from its **⋯** or right-click menu.

- **AWS profile**: choose one defined in `~/.aws/config` or `~/.aws/credentials`, or type its name. If the profile has a region, the region is filled in. Use the reload button after editing those files.
- **Get clusters and secrets**: lists the Aurora clusters and secrets in the region. Type in the list to filter it; words separated by spaces must all match. Choosing a cluster sets the DB engine and, if RDS manages its secret, the secret too. Clusters with the Data API disabled are listed with a warning. If there are more than 1,000 items, only some are shown.
- **DB engine**: used to split SQL into statements and to detect dangerous SQL, because MySQL and PostgreSQL write strings and comments differently.
- **Test connection**: checks that the cluster and secret can connect, by running `SELECT 1`.

## AWS login

The button on each connection shows its login state: red to log in, gray to log out. The state is checked at startup, after logging in, when an error shows that the login has expired, and when you return to the app.

- **Log in** runs `aws sso login` or `aws login`, depending on the profile, and opens your browser. If you close the browser by mistake, use **Stop**. Your SQL is not rerun automatically.
- **Log out** runs `aws sso logout` or `aws logout`. This deletes the credentials saved on your computer, so other tools are logged out too. For SSO, it affects all SSO profiles. You can't log out while SQL is running or a transaction is open.
- While logged out, you can't run SQL or expand the tree for that connection.
- Both need AWS CLI v2. On macOS, the app also looks in `/usr/local/bin` and `/opt/homebrew/bin`.

## Connection tree

The tree goes from connection to database, schema (PostgreSQL only), and then tables, views, functions and procedures.

| Action | Result |
| --- | --- |
| Double-click a connection or database | Expand or collapse it |
| Right-click a connection or database → **Open in new tab** | Open a new tab that runs SQL there |
| Double-click a table or view | Open `SELECT * FROM <table> LIMIT 100;` in a new tab, without running it |
| Right-click a table → **Table definition** | Show columns, indexes, foreign keys and the `CREATE` statement |
| Double-click a function or procedure | Show parameters, return type and the `CREATE` statement |
| ↑ / ↓, → / ←, Enter | Move, expand or collapse, and open |

- Clicking in the tree never changes where the current tab runs its SQL.
- The filter searches only the expanded items. Press Esc to clear it.
- System databases such as `information_schema` are hidden. You can show them in the settings.
- PostgreSQL has no command that outputs a `CREATE TABLE` statement, so it is built from the catalog. Partitions, inheritance, privileges and triggers are not included.
- Listing PostgreSQL functions needs version 11 or later. Aggregate functions and functions installed by extensions are not listed.
- In MySQL, you see the `CREATE` statement of a function only if you created it or have a privilege such as `SHOW_ROUTINE`.

## Tabs

Each tab has its own SQL, result and target (connection and database). The SQL and target are saved and restored the next time you start the app; results and definition tabs are not.

- **+** opens a tab with the same target as the current one. To use another connection, open a new tab from the tree.
- Change the database of a tab with the list above the editor.
- Right-click a tab to close it, the others, those to the right, or all of them. You are asked first if that would discard SQL. Tabs that are running or in a transaction stay open.

## Running SQL

Press Ctrl+Enter (Cmd+Enter on macOS) to run the selection or, if nothing is selected, the statement at the cursor. The Data API runs one statement at a time, so a selection with several statements is not run.

A statement times out after 45 seconds and is cancelled. Statements that start with `CREATE`, `ALTER`, `DROP`, `TRUNCATE`, `RENAME`, `OPTIMIZE` or `REINDEX` are not cancelled: they continue in the database after the timeout error. Don't run them again; check `SHOW PROCESSLIST` (`pg_stat_activity` in PostgreSQL) to see whether they have finished.

Results over 1,000 rows are split into pages. Changing pages does not run the SQL again.

## Confirmations

The app asks before running:

- `DROP` and `TRUNCATE`
- `UPDATE` and `DELETE` without `WHERE`, including inside a CTE or `EXPLAIN ANALYZE`
- any statement that may make changes, on a connection marked as production

How backslashes and MySQL version comments (`/*!80000 ... */`) are read depends on the database settings and version, so the app checks every possible reading. A `SELECT` that calls a function that changes data is not detected. While you use a production connection, the window has a red border.

## Transactions

Use the **BEGIN**, **COMMIT** and **ROLLBACK** buttons. There is one transaction at a time for the whole app. While it is open, you can look at and edit other tabs, but only run SQL in the transaction's tab. The Data API rolls a transaction back after 3 minutes without activity.

- **No response to `COMMIT`**: the app can't tell whether it was committed, and asks you to press **COMMIT** again. You can't run other SQL until then.
- **`COMMIT` rejected by the database**: the app tells you that nothing was committed.
- **Can't roll back** (for example because the login expired): **Discard state** resets only the app. The database rolls back by itself.

## Editor

- **Completion** appears as you type, or with Ctrl+Space: keywords, tables, and the columns of the tables used in the statement. The list is loaded once for each database. Restart the app to pick up changes to tables.
- **Format** (Shift+Alt+F) formats the selection or all of the SQL, using the syntax of the target's engine. If the SQL can't be read, it is left unchanged and the position of the problem is shown. It uses [sql-formatter](https://github.com/sql-formatter-org/sql-formatter).

## Results

**Copying rows**: click a row number to select a row (Shift for a range, Ctrl to add), then press Ctrl+C or right-click. Rows are copied as tab-separated text that you can paste into a spreadsheet. `NULL` becomes empty. A setting adds the column names.

**Saving**: **CSV** and **JSON** save all the fetched rows, not only the current page.

- CSV is UTF-8 with a BOM, so that Excel reads it correctly. `NULL` becomes empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a leading `'`, so that a spreadsheet doesn't run it as a formula. You can turn this off in the settings.
- JSON is an array of objects. Columns with the same name get a suffix such as `_2`.

## Editing results

You can edit a result if it comes from a simple `SELECT` on one table (`WHERE`, `ORDER BY` and `LIMIT` are fine) and includes the whole primary key. Otherwise the reason is shown above the table; for example, joins, `DISTINCT`, `GROUP BY`, CTEs and views are read-only.

- Double-click a cell, or select it and press Enter or F2. You can also set it to `NULL`, and add or delete rows.
- Computed, generated, binary and array columns can't be edited. In a new row, columns you leave untouched get the database default.
- Nothing is sent until you choose **Save changes** and confirm the generated SQL. Rows are identified by their original primary key, and values are sent as parameters.
- All changes run in one transaction, and are undone if any of them fails or a row no longer exists. If the tab already has an open transaction, they run inside it, and you commit or roll back yourself.
- The SQL run by saving is not added to the history.

## History

The last 200 statements from all tabs, with the time, target and outcome. Error messages are not kept, because they can contain data. Click an entry to put it in the editor; it is not run.

- **Result unknown** means that no response arrived, so the statement may or may not have run.
- Statements you cancelled, and the transaction buttons, are not recorded.
- Only the beginning is kept of statements over 20,000 characters. Older entries are also removed when the total exceeds 1,000,000 characters.

## Favorites

Save the selection or all of the SQL under a name with **☆** in the toolbar or in the history. Click a favorite to put it in the editor. Favorites don't remember a target, so you can use them with any connection. SQL over 20,000 characters can't be saved.

## Settings

Open them with the gear icon at the top right.

- **Language**: English or Japanese. Until you choose, the app follows your OS: Japanese if it is in Japanese, otherwise English. Original error messages from AWS and the database are not translated.
- **Include column names when copying rows**: off by default.
- **Prevent CSV values from running as formulas**: on by default.
- **Show system databases**: turns off again each time you start the app.
