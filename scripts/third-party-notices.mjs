/**
 * インストーラーに同梱する、ライブラリのライセンス表示（THIRD-PARTY-NOTICES.txt）を作る。
 *
 *   node scripts/third-party-notices.mjs
 *
 * 対象は、配布するアプリに入る Rust のクレート（Windows と macOS）と npm のパッケージ。ビルドやテストだけで使うものは含めない。
 * ライセンス文が見つからないものがあれば失敗する。その場合は、配布元のライセンス文を確かめて FALLBACKS に足す。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, "THIRD-PARTY-NOTICES.txt");
const TARGETS = ["x86_64-pc-windows-msvc", "aarch64-apple-darwin", "x86_64-apple-darwin"];
const LICENSE_FILE = /^(licen[sc]e|copying|copyright|notice|unlicense)/i;

/** パッケージにライセンス文が入っていないもの。`file` は配布元のリポジトリから写した文、`sameAs` は同じ配布元の別のパッケージ。 */
const FALLBACKS = [
  { name: /^webview2-com(-sys)?$/, file: "webview2-rs.txt" },
  { name: /^(base64-simd|vsimd)$/, file: "nugine-simd.txt" },
  { name: /^(objc2(-.+)?|block2|dispatch2)$/, file: "objc2.txt" },
  { name: /^alloc-stdlib$/, sameAs: "alloc-no-stdlib" },
  { name: /^selectors$/, sameAs: "cssparser" }, // どちらも MPL-2.0 の全文
  { name: /^railroad-diagrams$/, text: "CC0-1.0: https://creativecommons.org/publicdomain/zero/1.0/" },
];

/** フォルダーの直下にあるライセンス文。 */
function licenseTexts(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && LICENSE_FILE.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), "utf8"));
}

/** アプリにリンクされるクレート。手続きマクロとビルド用の依存は、できたアプリに入らないので除く。 */
function rustPackages() {
  const found = new Map();
  for (const target of TARGETS) {
    const args = ["metadata", "--format-version", "1", "--locked", "--filter-platform", target];
    const metadata = JSON.parse(execFileSync("cargo", args, { cwd: join(ROOT, "src-tauri"), maxBuffer: 2 ** 28 }));
    const packages = new Map(metadata.packages.map((p) => [p.id, p]));
    const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
    const seen = new Set();
    const queue = [metadata.resolve.root];
    while (queue.length > 0) {
      const id = queue.pop();
      const p = packages.get(id);
      if (seen.has(id) || p.targets.some((t) => t.kind.includes("proc-macro"))) continue;
      seen.add(id);
      for (const dep of nodes.get(id).deps) {
        if (dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
      }
      if (id === metadata.resolve.root) continue;
      found.set(id, {
        name: p.name,
        version: p.version,
        license: p.license ?? "see below",
        url: `https://crates.io/crates/${p.name}/${p.version}`,
        texts: licenseTexts(dirname(p.manifest_path)),
      });
    }
  }
  return [...found.values()];
}

/** 画面に入る npm のパッケージ。Tailwind CSS は開発用の依存だが、出力した CSS に入るので含める。 */
function npmPackages() {
  const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
  return Object.entries(lock.packages)
    .filter(([path, p]) => path === "node_modules/tailwindcss" || (path && !p.dev && !p.optional && !p.peer))
    .map(([path, p]) => {
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      const dir = join(ROOT, path);
      if (!existsSync(dir)) throw new Error(`${path} がありません。先に npm ci を実行してください`);
      return {
        name,
        version: p.version,
        license: p.license ?? "see below",
        url: `https://www.npmjs.com/package/${name}/v/${p.version}`,
        texts: licenseTexts(dir),
      };
    });
}

function htmlToText(html) {
  const named = { lt: "<", gt: ">", quot: '"', nbsp: " ", amp: "&" };
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/g, "")
    .replace(/<!--[\s\S]*?-->|<\/?[a-z!][^>]*>/gi, "")
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
    .replace(/&(\w+);/g, (whole, name) => named[name] ?? whole)
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n");
}

/** Rust の標準ライブラリ。どのクレートにも含まれないので、ツールチェーンに付いている文を使う。 */
function rustStandardLibrary() {
  const sysroot = execFileSync("rustc", ["--print", "sysroot"], { cwd: join(ROOT, "src-tauri"), encoding: "utf8" }).trim();
  const version = execFileSync("rustc", ["--version"], { cwd: join(ROOT, "src-tauri"), encoding: "utf8" }).split(" ")[1];
  const copyright = join(sysroot, "share", "doc", "rust", "COPYRIGHT-library.html");
  return {
    name: "Rust standard library",
    version,
    license: "MIT OR Apache-2.0",
    url: "https://github.com/rust-lang/rust",
    texts: existsSync(copyright) ? [htmlToText(readFileSync(copyright, "utf8"))] : [],
  };
}

const packages = [rustStandardLibrary(), ...rustPackages(), ...npmPackages()];
for (const p of packages.filter((p) => p.texts.length === 0)) {
  const fallback = FALLBACKS.find((f) => f.name.test(p.name));
  if (fallback?.file) p.texts = [readFileSync(join(ROOT, "scripts", "license-texts", fallback.file), "utf8")];
  else if (fallback?.sameAs) p.texts = packages.find((x) => x.name === fallback.sameAs)?.texts ?? [];
  else if (fallback?.text) p.texts = [fallback.text];
}
const missing = packages.filter((p) => p.texts.length === 0);
if (missing.length > 0) {
  console.error("ライセンス文が見つかりません。配布元で確かめて FALLBACKS に足してください:");
  for (const p of missing) console.error(`  ${p.name} ${p.version} (${p.license}) ${p.url}`);
  process.exit(1);
}

// 同じ文は 1 回だけ載せる（改行や字下げだけの違いは同じ文とみなす）
const groups = new Map();
for (const p of packages) {
  for (const text of p.texts) {
    const key = text.replace(/\s+/g, " ").trim();
    if (!groups.has(key)) groups.set(key, { text: text.replace(/\r\n/g, "\n").trim(), users: new Set() });
    groups.get(key).users.add(`${p.name} ${p.version}`);
  }
}
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const line = "=".repeat(80);
const list = packages.map((p) => `${p.name} ${p.version} | ${p.license} | ${p.url}`).sort(byName);
const texts = [...groups.values()].map((g) => `${line}\n${[...g.users].sort(byName).join(", ")}\n${line}\n\n${g.text}\n`);
writeFileSync(
  OUTPUT,
  `RDS Data Client includes the third-party software listed below.
The source code of each package is available at its URL. No package has been modified.

${list.join("\n")}

${texts.join("\n")}`,
);
console.log(`${packages.length} 個のライブラリ、${groups.size} 種類のライセンス文を THIRD-PARTY-NOTICES.txt に書きました`);
