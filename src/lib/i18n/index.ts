import { computed } from "vue";
import { useStorage } from "@vueuse/core";
import { en } from "./en";
import { ja, type Messages } from "./ja";

/** 画面の言語。 */
export type Language = "ja" | "en";

const MESSAGES: Record<Language, Messages> = { ja, en };

/** 設定に出す言語の選択肢。どの言語で表示していても選べるよう、名前はその言語で書く。 */
export const LANGUAGES: { id: Language; label: string }[] = [
  { id: "ja", label: "日本語" },
  { id: "en", label: "English" },
];

/** OS（WebView）の言語から決める、最初の言語。日本語でなければ英語にする。 */
export function languageOf(locale: string | undefined): Language {
  return /^ja\b/i.test(locale ?? "") ? "ja" : "en";
}

/** 設定で選んだ言語。選ぶまでは保存しない（OS の言語に合わせ続けるように）。 */
const chosen = useStorage<string>("rds-data-client.language", "", undefined, { writeDefaults: false });

/** 今の言語。書き換えると画面がすぐに切り替わり、端末に保存する。 */
export const language = computed<Language>({
  get: () => (chosen.value === "ja" || chosen.value === "en" ? chosen.value : languageOf(globalThis.navigator?.language)),
  set: (value) => {
    chosen.value = value;
  },
});

/**
 * 今の言語の文言。テンプレートでは `msg.common.close`、スクリプトでは `msg.value.common.close` と書く。
 * 切り替えたときに追従するよう、文言はモジュールの定数などに取り出さず、使うときに読む。
 */
export const msg = computed<Messages>(() => MESSAGES[language.value]);
