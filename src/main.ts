import { createApp, watch } from "vue";
import App from "./App.vue";
import { setLanguage } from "./lib/api";
import { language, type Language } from "./lib/i18n";
import "./styles/globals.css";

/** 画面の外（ページの言語と、Rust 側で作る文言）に、今の言語を伝える。 */
async function applyLanguage(value: Language) {
  document.documentElement.lang = value;
  // 伝えられなくても、Rust 側の文言が日本語のままになるだけなので、画面は使えるようにする
  await setLanguage(value).catch(() => {});
}

watch(language, applyLanguage);
// 起動してすぐのエラーも今の言語で出るよう、伝えてから画面を出す
void applyLanguage(language.value).then(() => createApp(App).mount("#app"));
