import { msg } from "./i18n";

/**
 * SQL テキストを扱う補助関数。
 *
 * Data API は 1 回の呼び出しで 1 文しか実行できないため、エディタの中から
 * 実行する文を切り出したり、危険な文かどうかを判定したりする。
 *
 * 文字列やコメントの書き方は DB エンジンによって異なるため、接続先のエンジン（方言）に
 * 合わせて字句解析する。主な違いは次のとおり。
 *
 * | 書き方                | MySQL                           | PostgreSQL                         |
 * | --------------------- | ------------------------------- | ---------------------------------- |
 * | `'...'` の中の `\`    | エスケープ                      | 文字（`E'...'` のときだけエスケープ）|
 * | `"..."`               | 文字列（`\` はエスケープ）      | 識別子                             |
 * | `#`                   | 行末までコメント                | 演算子                             |
 * | `--`                  | 後ろに空白があるときだけコメント | 常にコメント                       |
 * | `/* ... *\/`          | 入れ子にならない。`/*! *\/` は実行される（`/*!80000 *\/` はバージョンしだい） | 入れ子にできる |
 * | `$tag$ ... $tag$`     | なし                            | ドル引用符                         |
 */

export type Dialect = "mysql" | "postgresql";

/** エディタ内の 1 文の範囲。`to` は終端のセミコロンを含まない位置。 */
export interface StatementRange {
  from: number;
  to: number;
}

interface LexOptions {
  dialect: Dialect;
  /**
   * `'...'`（MySQL では `"..."` も）の中の `\` をエスケープとして扱うか。
   * MySQL は既定で扱い（NO_BACKSLASH_ESCAPES で扱わない）、
   * PostgreSQL は既定で扱わない（standard_conforming_strings が off なら扱う）。
   */
  backslashEscapes: boolean;
  /**
   * MySQL のバージョン付きコメント（`/*!80000 ... *\/`）の中身を実行されるものとして扱うか。
   * サーバーのバージョンが指定より古ければ、ただのコメントになる。
   */
  versionedCommentsExecute: boolean;
}

/** 既定の設定での字句解析のしかた。 */
function primary(dialect: Dialect): LexOptions {
  return { dialect, backslashEscapes: dialect === "mysql", versionedCommentsExecute: true };
}

/**
 * 危険な文の判定に使う字句解析のしかた。DB の設定やバージョンによって解釈が変わる部分は
 * どちらの解釈でも判定し、どれかで危険なら確認する。
 * - バックスラッシュをエスケープとするか（MySQL の NO_BACKSLASH_ESCAPES、PostgreSQL の standard_conforming_strings）
 * - MySQL のバージョン付きコメントの中身が実行されるか
 */
function variants(dialect: Dialect): LexOptions[] {
  const p = primary(dialect);
  const result: LexOptions[] = [];
  for (const backslashEscapes of [p.backslashEscapes, !p.backslashEscapes]) {
    for (const versionedCommentsExecute of dialect === "mysql" ? [true, false] : [true]) {
      result.push({ dialect, backslashEscapes, versionedCommentsExecute });
    }
  }
  return result;
}

/** トークンの種類。語・開き括弧・閉じ括弧・セミコロン・その他（文字列や引用符付きの識別子、記号）。 */
export type TokenKind = "word" | "open" | "close" | "semi" | "other";

interface Token {
  kind: TokenKind;
  /** kind が word のとき、大文字にした語。 */
  word: string | null;
  start: number;
  end: number;
  /** 括弧の深さ。開き括弧と閉じ括弧は、その括弧の内側の深さを持つ。 */
  depth: number;
}

/**
 * PostgreSQL のドル引用符の開始タグ（`$$` や `$body1$`）。`$1` のような位置パラメーターには一致しない。
 * タグの長さに上限はないため、`y` フラグで指定した位置から照合する。
 */
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;

/** text の i 文字目から始まるドル引用符のタグ。なければ null。 */
function dollarTagAt(text: string, i: number): string | null {
  DOLLAR_TAG.lastIndex = i;
  return DOLLAR_TAG.exec(text)?.[0] ?? null;
}
const WORD_START = /[A-Za-z_\u0080-\uffff]/;
const WORD_PART = /[A-Za-z0-9_$\u0080-\uffff]/;

/**
 * コメントと空白を除いて、語・括弧・セミコロン・その他（文字列や記号）のトークンに分ける。
 * 閉じていない文字列やコメントは、テキストの終わりまで続くものとして扱う。
 */
function lex(text: string, options: LexOptions): Token[] {
  const { dialect, backslashEscapes } = options;
  const mysql = dialect === "mysql";
  const tokens: Token[] = [];
  const n = text.length;
  let depth = 0;
  let i = 0;
  /** MySQL の実行されるコメント（`/*! ... *\/`）の中にいるか。 */
  let inExecutableComment = false;

  const push = (kind: TokenKind, start: number, end: number, word: string | null = null) => {
    if (kind === "open") depth++;
    tokens.push({ kind, word, start, end, depth });
    if (kind === "close") depth = Math.max(0, depth - 1);
  };

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    let tag: string | null = null;
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "-" && next === "-" && (!mysql || i + 2 >= n || /[\s\x00-\x1f]/.test(text[i + 2]))) {
      i = indexOrEnd(text, "\n", i + 2);
    } else if (ch === "#" && mysql) {
      i = indexOrEnd(text, "\n", i + 1);
    } else if (ch === "/" && next === "*") {
      // MySQL は /*! だけを実行する。MariaDB の /*M! は MySQL ではただのコメント
      const marker = mysql ? /^\/\*!(\d*)/.exec(text.slice(i, i + 16)) : null;
      if (marker && (marker[1] === "" || options.versionedCommentsExecute)) {
        // 中身は SQL として実行されるので、コメントとして飛ばさずに読み進める
        push("other", i, i + marker[0].length);
        inExecutableComment = true;
        i += marker[0].length;
      } else {
        i = mysql ? indexOrEnd(text, "*/", i + 2, 2) : skipNestedComment(text, i);
      }
    } else if (ch === "*" && next === "/" && inExecutableComment) {
      push("other", i, i + 2);
      inExecutableComment = false;
      i += 2;
    } else if (ch === "'") {
      const end = skipQuoted(text, i, "'", backslashEscapes);
      push("other", i, end);
      i = end;
    } else if (ch === '"') {
      // MySQL では文字列、PostgreSQL では識別子（バックスラッシュはエスケープではない）
      const end = skipQuoted(text, i, '"', mysql && backslashEscapes);
      push("other", i, end);
      i = end;
    } else if (ch === "`") {
      const end = skipQuoted(text, i, "`", false);
      push("other", i, end);
      i = end;
    } else if (ch === "$" && !mysql && (tag = dollarTagAt(text, i)) !== null) {
      const end = indexOrEnd(text, tag, i + tag.length, tag.length);
      push("other", i, end);
      i = end;
    } else if (ch === "(") {
      push("open", i, i + 1);
      i++;
    } else if (ch === ")") {
      push("close", i, i + 1);
      i++;
    } else if (ch === ";") {
      push("semi", i, i + 1);
      i++;
    } else if (WORD_START.test(ch)) {
      let j = i + 1;
      while (j < n && WORD_PART.test(text[j])) j++;
      const word = text.slice(i, j).toUpperCase();
      if (!mysql && word === "E" && text[j] === "'") {
        // PostgreSQL の E'...' はバックスラッシュをエスケープとして扱う
        const end = skipQuoted(text, j, "'", true);
        push("other", i, end);
        i = end;
      } else {
        push("word", i, j, word);
        i = j;
      }
    } else {
      push("other", i, i + 1);
      i++;
    }
  }
  return tokens;
}

/** 字句解析の結果の 1 トークン（`tokenizeVariants` が返す）。 */
export interface SqlToken {
  kind: TokenKind;
  /** kind が word のとき、大文字にした語。 */
  word: string | null;
  /** 元のテキスト（引用符付きの識別子や文字列は引用符も含む）。 */
  text: string;
  /** 括弧の深さ。開き括弧と閉じ括弧は、その括弧の内側の深さを持つ。 */
  depth: number;
}

/**
 * DB の設定やバージョンで変わるすべての解釈（`variants`）で字句解析し、それぞれの、
 * コメントと空白を除いたトークンを返す。先頭は既定の解釈。
 */
export function tokenizeVariants(text: string, dialect: Dialect): SqlToken[][] {
  return variants(dialect).map((options) => toSqlTokens(text, lex(text, options)));
}

function toSqlTokens(text: string, tokens: Token[]): SqlToken[] {
  return tokens.map((t) => ({ kind: t.kind, word: t.word, text: text.slice(t.start, t.end), depth: t.depth }));
}

/** テキストを文ごとの範囲に分ける。空の文やコメントだけの部分は含めない。 */
export function splitStatements(text: string, dialect: Dialect): StatementRange[] {
  return splitTokens(lex(text, primary(dialect)));
}

function splitTokens(tokens: Token[]): StatementRange[] {
  const ranges: StatementRange[] = [];
  let first: Token | null = null;
  let last: Token | null = null;
  for (const t of tokens) {
    if (t.kind === "semi") {
      if (first && last) ranges.push({ from: first.start, to: last.end });
      first = last = null;
    } else {
      first ??= t;
      last = t;
    }
  }
  if (first && last) ranges.push({ from: first.start, to: last.end });
  return ranges;
}

/**
 * カーソル位置にある文を返す。カーソルが文と文の間の空白にあるときは、
 * 直前の文を返す（`SELECT 1;|` のように文末で実行する操作に合わせる）。
 */
export function statementAt(text: string, pos: number, dialect: Dialect): StatementRange | null {
  const ranges = splitStatements(text, dialect);
  if (ranges.length === 0) return null;
  let candidate: StatementRange | null = null;
  for (const range of ranges) {
    if (range.from <= pos) candidate = range;
    if (range.from <= pos && pos <= range.to) return range;
  }
  return candidate ?? ranges[0];
}

/** 読み取りだけを行う文の先頭のキーワード。 */
const READ_ONLY = new Set(["SELECT", "SHOW", "EXPLAIN", "DESCRIBE", "DESC", "VALUES", "TABLE", "WITH"]);

/** 書き込みを行うキーワード。文のどこに現れても変更系とみなす（CTE や EXPLAIN ANALYZE の中も含む）。 */
const WRITE_WORDS = new Set(["INSERT", "UPDATE", "DELETE", "MERGE", "UPSERT", "INTO", "COPY", "CALL", "DO"]);

/**
 * 直前にこれらの語があるときの UPDATE / DELETE は文ではない。
 * 例: `FOR UPDATE`、`ON DELETE CASCADE`、`ON DUPLICATE KEY UPDATE`、`DO UPDATE`、`AFTER UPDATE ON`。
 */
const NOT_A_STATEMENT_BEFORE = new Set(["FOR", "ON", "KEY", "DO", "BEFORE", "AFTER", "OR", "OF"]);

/** 権限の付与では UPDATE などは操作の名前なので、DML として扱わない。 */
const PRIVILEGE_STATEMENTS = new Set(["GRANT", "REVOKE"]);

/**
 * 実行前に確認が必要な文なら、その理由を返す。
 *
 * バックスラッシュの扱いは DB の設定で変わるため、既定と逆の解釈でも判定し、
 * どちらかで危険と判定されたら確認する。
 * キーワードだけで判定するため、SELECT から呼んだ関数による変更（setval など）は見分けられない。
 * 本番環境の確認は、見分けられない場合に確認する側へ倒す。
 */
export function dangerReason(sql: string, production: boolean, dialect: Dialect): string | null {
  for (const options of variants(dialect)) {
    const reason = judge(lex(sql, options), production);
    if (reason) return reason;
  }
  return null;
}

function judge(tokens: Token[], production: boolean): string | null {
  const words = tokens.filter((t) => t.kind === "word");
  const has = (w: string) => words.some((t) => t.word === w);
  const first = words[0]?.word ?? "";
  const single = !tokens.some((t) => t.kind === "semi");
  // ANALYZE のない EXPLAIN は実行計画を表示するだけで、文は実行しない
  if (first === "EXPLAIN" && single && !has("ANALYZE") && !has("ANALYSE") && !hasUnreadableExplainOptions(tokens)) {
    return null;
  }

  if (has("DROP")) return msg.value.danger.drop;
  if (has("TRUNCATE")) return msg.value.danger.truncate;

  if (!PRIVILEGE_STATEMENTS.has(first)) {
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (t.word !== "DELETE" && t.word !== "UPDATE") continue;
      const prev = k > 0 && tokens[k - 1].kind === "word" ? tokens[k - 1].word! : "";
      if (NOT_A_STATEMENT_BEFORE.has(prev)) continue;
      if (!hasWhereAtSameDepth(tokens, k)) {
        return msg.value.danger.noWhere(t.word);
      }
    }
  }

  if (production && !isReadOnly(words)) {
    return msg.value.danger.production;
  }
  return null;
}

function isReadOnly(words: Token[]): boolean {
  if (!READ_ONLY.has(words[0]?.word ?? "")) return false;
  // SELECT ... INTO や EXPLAIN ANALYZE DELETE、WITH ... DELETE などは書き込みになる
  return !words.some((t) => WRITE_WORDS.has(t.word!));
}

/**
 * `EXPLAIN (...)` のオプションに、語以外のトークンがあるか。
 * PostgreSQL ではオプション名を `("analyze")` や `(U&"analyze")` のように引用符付きの識別子で書けるため、
 * 語以外があると ANALYZE かどうかを見分けられない。その場合は文が実行されるものとして判定する
 * （`(COSTS OFF, VERBOSE)` のカンマなどでも確認する側に倒れるが、安全側なので許容する）。
 */
function hasUnreadableExplainOptions(tokens: Token[]): boolean {
  const k = tokens.findIndex((t) => t.word === "EXPLAIN");
  const open = tokens[k + 1];
  if (open?.kind !== "open") return false;
  for (let j = k + 2; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.kind === "close" && t.depth === open.depth) return false;
    if (t.kind !== "word") return true;
  }
  return false;
}

/** k 番目の UPDATE / DELETE と同じ括弧・同じ文の中に WHERE があるか。サブクエリの WHERE は数えない。 */
function hasWhereAtSameDepth(tokens: Token[], k: number): boolean {
  const depth = tokens[k].depth;
  for (let j = k + 1; j < tokens.length; j++) {
    const t = tokens[j];
    if (t.kind === "semi") return false; // 文が終わった
    if (t.kind === "close" && t.depth === depth) return false; // 自分を囲む括弧が閉じた
    if (t.depth < depth) return false;
    if (t.depth === depth && t.word === "WHERE") return true;
  }
  return false;
}

/**
 * テーブルやインデックスなどの構造を変える文の、先頭のキーワード。
 * OPTIMIZE（MySQL）と REINDEX（PostgreSQL）も、テーブルやインデックスを作り直すので含める。
 */
const DDL = new Set(["CREATE", "ALTER", "DROP", "TRUNCATE", "RENAME", "OPTIMIZE", "REINDEX"]);

/**
 * 構造を変える文（DDL）か。DB の設定やバージョンで解釈が変わるときは、どれかの解釈で DDL なら true。
 * DDL は途中で止めるとデータ構造が壊れるおそれがあるため、Data API の時間切れの後も続けさせるのに使う。
 */
export function isDdl(sql: string, dialect: Dialect): boolean {
  return variants(dialect).some((options) => DDL.has(lex(sql, options).find((t) => t.kind === "word")?.word ?? ""));
}

function skipQuoted(text: string, i: number, quote: string, backslashEscapes: boolean): number {
  let j = i + 1;
  while (j < text.length) {
    if (backslashEscapes && text[j] === "\\") {
      j += 2;
    } else if (text[j] === quote) {
      if (text[j + 1] === quote) j += 2; // '' のような二重の引用符はエスケープ
      else return j + 1;
    } else {
      j++;
    }
  }
  return text.length;
}

/** PostgreSQL の入れ子にできるブロックコメントを飛ばす。 */
function skipNestedComment(text: string, i: number): number {
  let level = 0;
  let j = i;
  while (j < text.length) {
    if (text.startsWith("/*", j)) {
      level++;
      j += 2;
    } else if (text.startsWith("*/", j)) {
      level--;
      j += 2;
      if (level === 0) return j;
    } else {
      j++;
    }
  }
  return text.length;
}

function indexOrEnd(text: string, search: string, from: number, extra = 0): number {
  const idx = text.indexOf(search, from);
  return idx < 0 ? text.length : idx + extra;
}
