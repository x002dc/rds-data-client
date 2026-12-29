import { reactive, watch } from "vue";
import { loginStatus, type CommandError } from "@/lib/api";
import {
  createLoginBook,
  isLoggedOut,
  loggedOutProfiles,
  markFailed,
  markReached,
  needsLoginRecheck,
  setLoginStatus,
  startLoginQuery,
  type LoginState,
  type LoginStatuses,
} from "@/lib/login";

/**
 * プロファイルごとのログイン状態（空は既定のプロファイル）。`profiles` は接続先のプロファイルの並びで、
 * まだ確かめていないプロファイルが現れたら（起動時と、接続先を追加したとき）ログイン状態を確かめる。
 * 状態の書き換えは login.ts の関数で行う（古い問い合わせの応答で上書きしないように、書き換えた回数を数える）。
 */
export function useLoginStatus(profiles: () => string[]) {
  /** ツリーのログインアイコンの色にも使う。 */
  const loginStatuses = reactive<LoginStatuses>({});
  const book = createLoginBook(loginStatuses);

  async function checkLogin(profile: string) {
    setLoginStatus(book, profile, "checking");
    const apply = startLoginQuery(book, profile);
    let next: LoginState;
    try {
      next = await loginStatus(profile);
    } catch {
      next = "unknown";
    }
    apply(next);
  }

  watch(
    () => [...new Set(profiles())],
    (list) => {
      for (const p of list) if (!(p in loginStatuses)) void checkLogin(p);
    },
    { immediate: true },
  );

  /** プロファイルのログイン状態を確かめ直す。確かめる間は今の状態のまま（「確かめています」にはしない）。 */
  function recheckProfiles(list: string[]) {
    for (const profile of list) {
      const apply = startLoginQuery(book, profile);
      loginStatus(profile)
        .then(apply)
        .catch(() => {});
    }
  }

  /**
   * AWS の呼び出しが失敗したら、ログイン状態に反映する。ログイン切れと分かれば未ログインにし、
   * 認証情報を読めなかったが判定できないエラーなら、そのプロファイルを確かめ直す。
   */
  function onAwsError(err: CommandError, profile: string | null) {
    markFailed(book, err);
    if (profile !== null && needsLoginRecheck(err)) recheckProfiles([profile]);
  }

  return {
    loginStatuses,
    /** プロファイルが未ログインなら true。null（実行先がない）なら false。 */
    isLoggedOut: (profile: string | null) => isLoggedOut(loginStatuses, profile),
    setLoginStatus: (profile: string, status: LoginState) => setLoginStatus(book, profile, status),
    /** AWS に届いたなら、ターミナルなどでログインし直したということ。 */
    markReached: (profile: string | null) => markReached(book, profile),
    onAwsError,
    recheckProfiles,
    /** 未ログインのプロファイルを確かめ直す（ターミナルなどでログインし直したときのために）。 */
    recheckLoggedOut: () => recheckProfiles(loggedOutProfiles(loginStatuses)),
  };
}
