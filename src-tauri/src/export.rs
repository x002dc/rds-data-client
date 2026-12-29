//! 実行結果をファイルに保存する。
//!
//! 保存先は、ここで開く保存のダイアログで利用者が選ぶ。画面（JavaScript）からはファイルの中身と
//! ダイアログに最初に入れるファイル名だけを受け取り、保存先のパスは受け取らない
//! （画面から好きな場所のファイルを書き換えられないように）。

use std::path::PathBuf;

use serde::Deserialize;
use tauri::{Runtime, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::data_api::CommandError;
use crate::i18n::tr;

/// 保存の形式。画面から `"csv"` / `"json"` で受け取る（画面の `ExportFormat`（src/lib/exportResult.ts）と値をそろえる）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Csv,
    Json,
}

impl ExportFormat {
    /// 保存のダイアログのファイルの種類（名前と拡張子）。
    fn filter(self) -> (&'static str, &'static str) {
        match self {
            ExportFormat::Csv => ("CSV", "csv"),
            ExportFormat::Json => ("JSON", "json"),
        }
    }
}

fn error(message: String, hint: Option<&str>) -> CommandError {
    CommandError::other(message, hint.map(str::to_string))
}

fn write_failed(e: &dyn std::fmt::Display) -> String {
    tr(
        format!("ファイルに書き込めませんでした: {e}"),
        format!("Couldn't write to the file: {e}"),
    )
}

/// 保存のダイアログを開き、選ばれた場所に `contents` を書き込む。
/// 保存したパスを返す。ダイアログを閉じた（キャンセルした）ら `None`。
pub async fn save<R: Runtime>(
    window: &WebviewWindow<R>,
    format: ExportFormat,
    file_name: String,
    contents: String,
) -> Result<Option<String>, CommandError> {
    let (filter_name, extension) = format.filter();
    let dialog = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(tr("結果を保存", "Save result"))
        .set_file_name(file_name)
        .add_filter(filter_name, &[extension]);
    // ダイアログは閉じるまで待つので、画面の処理を止めないよう別のスレッドで開く
    let chosen = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await
        .map_err(|e| {
            error(
                tr(
                    format!("保存のダイアログを開けませんでした: {e}"),
                    format!("Couldn't open the save dialog: {e}"),
                ),
                None,
            )
        })?;
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    let path: PathBuf = chosen.into_path().map_err(|e| {
        error(
            tr(
                format!("保存先を読み取れませんでした: {e}"),
                format!("Couldn't read the save location: {e}"),
            ),
            None,
        )
    })?;

    let target = path.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&target, contents))
        .await
        .map_err(|e| error(write_failed(&e), None))?
        .map_err(|e| {
            error(
                write_failed(&e),
                Some(tr("ほかのアプリでそのファイルを開いていないか、書き込める場所かを確かめてください", "Check that the file isn't open in another app and that you can write to that location")),
            )
        })?;
    Ok(Some(path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_format_from_ui() {
        let csv: ExportFormat = serde_json::from_str("\"csv\"").unwrap();
        let json: ExportFormat = serde_json::from_str("\"json\"").unwrap();
        assert_eq!(csv.filter(), ("CSV", "csv"));
        assert_eq!(json.filter(), ("JSON", "json"));
        assert!(serde_json::from_str::<ExportFormat>("\"xlsx\"").is_err());
    }
}
