# Contributing

## Setup

Install the [Tauri prerequisites](https://tauri.app/start/prerequisites/), Rust 1.94.1 or later, and Node.js 22 (22.12 or later), 24, or 26 or later, then:

```sh
npm install
npm run tauri dev
```

## Checks

Run these before opening a pull request. GitHub Actions runs them too, with the Rust checks on both Windows and macOS:

```sh
npm run build                               # type check (UI and E2E tests) and UI build
npm test                                    # unit tests (vitest)
npm run e2e                                 # UI tests (Playwright)

cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

Before the first `npm run e2e`, install the browser with `npx playwright install chromium`.

- **Unit tests** sit next to the file they test (`src/**/*.test.ts`, and `mod tests` in the Rust files).
- **UI tests** (`e2e/*.e2e.ts`) open only the UI in Chromium and replace the calls to Rust with fake responses (`e2e/support/app.ts`). They never connect to AWS or a database, so they don't cover the Rust side or the macOS web view. Screenshots are saved in `test-results/screens/`.

## Code layout

The app is built with [Tauri 2](https://tauri.app/), Rust, Vue 3 and TypeScript. The SQL editor is CodeMirror 6.

| Path | Contents |
| --- | --- |
| `src-tauri/src/` | Rust: Data API calls, AWS login, listing clusters and secrets, saving files |
| `src/components/` | UI components |
| `src/composables/` | UI state and its logic (`use*.ts`) |
| `src/editor/` | SQL editor extensions: completion, highlighting, formatting |
| `src/lib/` | Logic that doesn't depend on UI components |
| `src/lib/api.ts` | The only place that calls Rust |
| `src/lib/i18n/` | UI text |

A few rules that matter:

- **Credentials stay in Rust.** Don't pass AWS credentials to the UI.
- **SQL and `COMMIT` are never retried automatically**, because a lost response doesn't mean that the statement didn't run.
- **UI text needs both languages.** Add it to both `ja.ts` and `en.ts`; a missing entry is a type error. For text created in Rust, use `tr(ja, en)`.
- Existing code comments and test names are in Japanese. English is welcome too, and you can write issues and pull requests in either language.
