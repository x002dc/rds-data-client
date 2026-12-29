import { defineConfig, devices } from "@playwright/test";

/**
 * 画面の動作確認（E2E）。Vite の開発サーバーで画面だけを Chromium で開き、Rust 側（AWS）への呼び出しは偽の応答に差し替える。
 * 本物の AWS や DB にはつながらない。差し替えの仕組みは e2e/support/app.ts を参照。
 *
 * ファイル名は *.e2e.ts にする（vitest の対象（*.test.ts / *.spec.ts）と分けるため）。
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:1420",
    // Tauri のウィンドウの初期の大きさ（src-tauri/tauri.conf.json）に合わせる
    viewport: { width: 1200, height: 800 },
    locale: "ja-JP",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:1420",
    // `npm run tauri dev` などで開発サーバーがすでに動いていれば、それを使う
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
