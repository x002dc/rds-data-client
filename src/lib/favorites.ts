import { msg } from "./i18n";

/**
 * SQL のお気に入り。名前を付けた SQL を端末（localStorage）に残し、エディタに入れて使う。
 * 実行先は持たない（どの接続先でも使えるように）。
 */

export const FAVORITES_KEY = "rds-data-client.favorites";

/** 名前の長さの上限（文字数）。 */
export const FAVORITE_NAME_LIMIT = 100;

/**
 * 1 件の SQL の長さの上限（文字数）。超える SQL は登録できない。
 * 大きな INSERT などで端末の保存領域（数 MB）を使い切ると、タブや履歴の保存もできなくなるため。
 */
export const FAVORITE_SQL_LIMIT = 20000;

export interface Favorite {
  id: string;
  name: string;
  sql: string;
}

/** お気に入りを読み込む。壊れた値は捨てる。 */
export function loadFavorites(storage: Pick<Storage, "getItem">): Favorite[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(FAVORITES_KEY) ?? "[]");
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? parsed.filter(isFavorite) : [];
}

function isFavorite(value: unknown): value is Favorite {
  if (!value || typeof value !== "object") return false;
  const f = value as Record<string, unknown>;
  return typeof f.id === "string" && typeof f.name === "string" && typeof f.sql === "string";
}

/** 登録するときの名前の初期値。SQL の最初の空でない行（空白は 1 つにまとめ、長ければ切る）。 */
export function defaultFavoriteName(sql: string): string {
  const line = sql.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  return line.trim().replace(/\s+/g, " ").slice(0, 50);
}

/** 名前が使えないときの理由。使えるなら null。 */
export function favoriteNameError(name: string): string | null {
  if (name.trim() === "") return msg.value.favorites.nameRequired;
  if (name.trim().length > FAVORITE_NAME_LIMIT) return msg.value.favorites.nameTooLong(FAVORITE_NAME_LIMIT);
  return null;
}

/** SQL が登録できないときの理由。登録できるなら null。 */
export function favoriteSqlError(sql: string): string | null {
  if (sql.trim() === "") return msg.value.favorites.noSql;
  if (sql.trim().length > FAVORITE_SQL_LIMIT) {
    return msg.value.favorites.sqlTooLong(FAVORITE_SQL_LIMIT);
  }
  return null;
}

/** 新しいお気に入りを先頭に足す。名前と SQL の前後の空白は取り除く。 */
export function addFavorite(favorites: Favorite[], favorite: Favorite): Favorite[] {
  return [{ ...favorite, name: favorite.name.trim(), sql: favorite.sql.trim() }, ...favorites];
}

/** お気に入りの名前を変える。 */
export function renameFavorite(favorites: Favorite[], id: string, name: string): Favorite[] {
  return favorites.map((f) => (f.id === id ? { ...f, name: name.trim() } : f));
}

/** お気に入りを消す。 */
export function removeFavorite(favorites: Favorite[], id: string): Favorite[] {
  return favorites.filter((f) => f.id !== id);
}

/** 名前か SQL に、空白で区切った語がすべて含まれるお気に入り（大文字と小文字は区別しない）。 */
export function filterFavorites(favorites: Favorite[], query: string): Favorite[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return favorites;
  return favorites.filter((f) => {
    const text = `${f.name}\n${f.sql}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
