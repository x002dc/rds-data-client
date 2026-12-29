//! 画面に出す文言の言語。
//!
//! 言語は画面側が決めて `set_language` で知らせる。エラーの文言はコマンドのあちこちで作るので、
//! 引数で引き回さず、アプリ全体で 1 つの値として持つ。
//! AWS や DB が返したエラーの原文は訳さない。

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;

/// 画面の言語。値は画面側（`src/lib/i18n`）の `Language` と同じ。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Ja,
    En,
}

/// 英語で表示しているか。画面から知らされるまでは日本語。
static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn set_language(language: Language) {
    ENGLISH.store(language == Language::En, Ordering::Relaxed);
}

/// 今の言語の文言を選ぶ。
pub fn tr<T>(ja: T, en: T) -> T {
    let language = if ENGLISH.load(Ordering::Relaxed) {
        Language::En
    } else {
        Language::Ja
    };
    pick(language, ja, en)
}

fn pick<T>(language: Language, ja: T, en: T) -> T {
    match language {
        Language::Ja => ja,
        Language::En => en,
    }
}

// 言語はアプリ全体の値で、テストは並列に動くので、テストでは `set_language` で切り替えない
// （ほかのテストが確かめる日本語の文言が変わってしまうため）。
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 言語に合わせて文言を選ぶ() {
        assert_eq!(pick(Language::Ja, "閉じる", "Close"), "閉じる");
        assert_eq!(pick(Language::En, "閉じる", "Close"), "Close");
    }

    #[test]
    fn 画面から知らされるまでは日本語() {
        assert_eq!(tr("閉じる", "Close"), "閉じる");
    }

    #[test]
    fn 画面側と同じ値を受け取る() {
        let parse = |s: &str| serde_json::from_str::<Language>(s).ok();
        assert_eq!(parse("\"ja\""), Some(Language::Ja));
        assert_eq!(parse("\"en\""), Some(Language::En));
        assert_eq!(parse("\"fr\""), None);
    }
}
