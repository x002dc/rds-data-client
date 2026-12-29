import { describe, expect, it } from "vitest";
import {
  addFavorite,
  defaultFavoriteName,
  FAVORITE_NAME_LIMIT,
  FAVORITE_SQL_LIMIT,
  FAVORITES_KEY,
  favoriteNameError,
  favoriteSqlError,
  filterFavorites,
  loadFavorites,
  removeFavorite,
  renameFavorite,
  type Favorite,
} from "./favorites";

const fav = (id: string, name = "件数", sql = "SELECT count(*) FROM users"): Favorite => ({ id, name, sql });

const storage = (value: string | null) => ({ getItem: (key: string) => (key === FAVORITES_KEY ? value : null) });

describe("addFavorite", () => {
  it("新しいお気に入りを先頭に足す", () => {
    const list = addFavorite(addFavorite([], fav("1")), fav("2"));
    expect(list.map((f) => f.id)).toEqual(["2", "1"]);
  });

  it("名前と SQL の前後の空白を取り除く", () => {
    expect(addFavorite([], fav("1", "  件数 ", "\n SELECT 1;\n\n"))).toEqual([fav("1", "件数", "SELECT 1;")]);
  });
});

describe("renameFavorite / removeFavorite", () => {
  it("指定したお気に入りだけ名前を変える（前後の空白は取り除く）", () => {
    const list = renameFavorite([fav("1", "a"), fav("2", "b")], "2", " c ");
    expect(list.map((f) => f.name)).toEqual(["a", "c"]);
  });

  it("指定したお気に入りだけ消す", () => {
    expect(removeFavorite([fav("1"), fav("2")], "1").map((f) => f.id)).toEqual(["2"]);
  });
});

describe("defaultFavoriteName", () => {
  it("最初の空でない行を、空白を 1 つにまとめて使う", () => {
    expect(defaultFavoriteName("\n\n  SELECT   *\tFROM users\nWHERE id = 1")).toBe("SELECT * FROM users");
  });

  it("50 文字を超える行は切る", () => {
    expect(defaultFavoriteName("x".repeat(80))).toBe("x".repeat(50));
  });

  it("空の SQL は空の名前", () => {
    expect(defaultFavoriteName("  \n ")).toBe("");
  });
});

describe("favoriteNameError / favoriteSqlError", () => {
  it("空白だけの名前と、長すぎる名前は使えない", () => {
    expect(favoriteNameError(" ")).toBe("名前を入力してください");
    expect(favoriteNameError("x".repeat(FAVORITE_NAME_LIMIT))).toBeNull();
    expect(favoriteNameError("x".repeat(FAVORITE_NAME_LIMIT + 1))).toContain(`${FAVORITE_NAME_LIMIT} 文字以内`);
  });

  it("空の SQL と、長すぎる SQL は登録できない", () => {
    expect(favoriteSqlError("\n ")).toBe("登録する SQL がありません");
    expect(favoriteSqlError("x".repeat(FAVORITE_SQL_LIMIT))).toBeNull();
    expect(favoriteSqlError("x".repeat(FAVORITE_SQL_LIMIT + 1))).toContain("長すぎる");
  });
});

describe("filterFavorites", () => {
  const list = [fav("1", "ユーザー数", "SELECT count(*) FROM users"), fav("2", "注文", "SELECT * FROM orders")];

  it("名前か SQL に、すべての語が含まれるものだけを返す（大文字と小文字は区別しない）", () => {
    expect(filterFavorites(list, "ユーザー").map((f) => f.id)).toEqual(["1"]);
    expect(filterFavorites(list, "select ORDERS").map((f) => f.id)).toEqual(["2"]);
    expect(filterFavorites(list, "select users orders")).toEqual([]);
  });

  it("空の入力ならすべてを返す", () => {
    expect(filterFavorites(list, "  ")).toEqual(list);
  });
});

describe("loadFavorites", () => {
  it("保存したお気に入りを読み込む", () => {
    expect(loadFavorites(storage(JSON.stringify([fav("1")])))).toEqual([fav("1")]);
  });

  it("保存がない・壊れている・配列でないときは空", () => {
    expect(loadFavorites(storage(null))).toEqual([]);
    expect(loadFavorites(storage("{"))).toEqual([]);
    expect(loadFavorites(storage('{"id":"1"}'))).toEqual([]);
  });

  it("形の合わない値は捨てる", () => {
    const saved = [fav("1"), { id: "2", name: "x" }, null, { id: 3, name: "y", sql: "z" }];
    expect(loadFavorites(storage(JSON.stringify(saved)))).toEqual([fav("1")]);
  });
});
