import type { CommandError, LoginStatus } from "./api";

/** ログイン状態。Rust 側が返す状態に、確かめている途中（checking）を加えたもの。 */
export type LoginState = LoginStatus | "checking";

/**
 * プロファイルごとのログイン状態（キーはプロファイル名。空文字は既定のプロファイル）。
 * 未ログインなら、そのプロファイルの接続先では AWS に問い合わせる操作（実行・BEGIN・COMMIT・ROLLBACK・一覧の取得）をさせない。
 */
export type LoginStatuses = Record<string, LoginState>;

/**
 * ログイン状態と、書き換えの新しさ。ログイン状態は、ここにある関数だけで書き換える。
 * 書き換え（ログインが終わった、ログイン切れのエラーが返った など）と問い合わせの開始に、順番の番号（clock）を振り、
 * プロファイルごとに最後に書き込んだものの番号（latest）を覚える。問い合わせの応答は、それより新しい書き込みが
 * まだないときだけ使う（古い問い合わせの応答で、新しい状態を上書きしないように）。
 */
export interface LoginBook {
  statuses: LoginStatuses;
  clock: number;
  latest: Map<string, number>;
}

/**
 * 渡したログイン状態を、ここにある関数で書き換えられるようにまとめる。中身はそのまま使い、書き換えの番号は 0 から数える。
 * `statuses` には画面で使う（reactive にした）オブジェクトを渡す。
 */
export function createLoginBook(statuses: LoginStatuses): LoginBook {
  return { statuses, clock: 0, latest: new Map() };
}

/** そのプロファイルのログイン状態を書き換える（それより前に始めた問い合わせの応答は、あとで返っても使わない）。 */
export function setLoginStatus(book: LoginBook, profile: string, status: LoginState): void {
  book.latest.set(profile, ++book.clock);
  book.statuses[profile] = status;
}

/**
 * ログイン状態の問い合わせを始める。返す関数に応答を渡すと、問い合わせを始めたあとに新しい書き込み
 * （書き換えか、あとから始めた問い合わせの応答）がなければ反映する。
 */
export function startLoginQuery(book: LoginBook, profile: string): (status: LoginState) => void {
  const started = ++book.clock;
  return (status) => {
    if ((book.latest.get(profile) ?? 0) > started) return;
    book.latest.set(profile, started);
    book.statuses[profile] = status;
  };
}

/** 未ログインと分かっているなら true。確かめ中や不明のときは false（誤って操作できなくならないように）。 */
export function isLoggedOut(statuses: LoginStatuses, profile: string | null): boolean {
  return profile !== null && statuses[profile] === "logged_out";
}

/** AWS の呼び出しがログイン切れのエラーで失敗したら、そのプロファイルを未ログインにする。 */
export function markFailed(book: LoginBook, err: CommandError): void {
  if (err.login) setLoginStatus(book, err.login.profile ?? "", "logged_out");
}

/**
 * ログイン切れとは判定できなかったが、認証情報を読み込めなかったエラーなら true。
 * AWS CLI の文面が変わるなどで判定から漏れることがあるので、そのプロファイルのログイン状態を確かめ直すのに使う。
 */
export function needsLoginRecheck(err: CommandError): boolean {
  return !err.login && err.kind === "credentials";
}

/** AWS の呼び出しが通ったら、未ログインだったプロファイルをログイン済みにする（ターミナルなどでログインし直したとき）。 */
export function markReached(book: LoginBook, profile: string | null): void {
  if (profile !== null && book.statuses[profile] === "logged_out") setLoginStatus(book, profile, "logged_in");
}

/** そのプロファイルのログイン切れのエラーなら true。ログインし直したら消してよいエラー。 */
export function isLoginErrorFor(err: CommandError | null, profile: string): boolean {
  return !!err?.login && (err.login.profile ?? "") === profile;
}

/** 未ログインのプロファイル。画面に戻ったときに確かめ直す対象。 */
export function loggedOutProfiles(statuses: LoginStatuses): string[] {
  return Object.keys(statuses).filter((p) => statuses[p] === "logged_out");
}
