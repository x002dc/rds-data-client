import type { ConnectionFields } from "./api";
import { msg } from "./i18n";

/**
 * 保存する接続先。名前を付けて複数保存できる。
 * SQL を実行するデータベースはツリーで選ぶので、ここには持たない。
 */
export type SavedConnection = ConnectionFields & {
  id: string;
  name: string;
};

/** ツリーで選んだ SQL の実行先。`database` が空なら、シークレットの既定のデータベースで実行する。 */
export interface ActiveTarget {
  connectionId: string;
  database: string;
}

export const CONNECTIONS_KEY = "rds-data-client.connections";
/** 以前の版で実行先を 1 つだけ保存していたキー。今はタブごとに保存するので、タブの形式へ引き継ぐときだけ読む。 */
export const ACTIVE_KEY = "rds-data-client.active";
/** 接続先を 1 つだけ保存していた以前の形式。最初の起動のときに複数保存の形式へ引き継ぐ。 */
export const LEGACY_KEY = "rds-data-client.connection";

/** 新しい接続先の初期値。 */
export function emptyConnection(id: string): SavedConnection {
  return {
    id,
    name: "",
    profile: "",
    region: "ap-northeast-1",
    resourceArn: "",
    secretArn: "",
    engine: "",
    production: false,
  };
}

/** クラスター ARN の末尾（クラスター識別子）。名前の初期値に使う。 */
export function clusterName(arn: string): string {
  return arn.split(":").pop() ?? "";
}

/** 接続先を保存できない理由。保存できるなら空。 */
export function connectionProblem(c: SavedConnection): string {
  if (!c.name.trim()) return msg.value.connectionForm.problem.name;
  if (!c.resourceArn) return msg.value.connectionForm.problem.clusterArn;
  if (!c.secretArn) return msg.value.connectionForm.problem.secretArn;
  if (!c.engine) return msg.value.connectionForm.problem.engine;
  return "";
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** 保存されていた値を、足りない項目や型の違う項目を初期値で補って接続先にする。id がなければ使えない。 */
function normalize(raw: unknown): SavedConnection | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const base = emptyConnection(id);
  const engine = r.engine === "mysql" || r.engine === "postgresql" ? r.engine : "";
  return {
    id,
    name: str(r.name),
    // 入力欄では前後の空白を除いている。Rust 側のログインの判定と同じ名前になるよう、読み込み時もそろえる
    profile: str(r.profile).trim(),
    region: str(r.region, base.region),
    resourceArn: str(r.resourceArn),
    secretArn: str(r.secretArn),
    engine,
    production: r.production === true,
  };
}

function parse(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 保存されていた接続先を読み込む。`active` は以前の版で保存していた実行先で、タブの形式へ引き継ぐときだけ使う。
 * 複数保存の形式がまだなければ、以前の 1 つだけの形式から引き継ぐ（そのときのデータベースは実行先にする）。
 */
export function loadSavedState(
  storage: Pick<Storage, "getItem">,
  newId: () => string,
): { connections: SavedConnection[]; active: ActiveTarget | null } {
  const stored = parse(storage.getItem(CONNECTIONS_KEY));
  let connections: SavedConnection[];
  let legacyDatabase: string | null = null;
  if (Array.isArray(stored)) {
    // 同じ id が重なっていたら最初のものだけを使う（タブの実行先やツリーの状態を id で引くため）
    const seen = new Set<string>();
    connections = stored
      .map(normalize)
      .filter((c): c is SavedConnection => c !== null && !seen.has(c.id) && !!seen.add(c.id));
  } else {
    const legacy = parse(storage.getItem(LEGACY_KEY));
    const migrated = legacy && typeof legacy === "object" ? normalize({ ...legacy, id: newId() }) : null;
    // 入力途中で何も設定していなかったものは引き継がない
    if (migrated && (migrated.resourceArn || migrated.secretArn)) {
      migrated.name = clusterName(migrated.resourceArn) || msg.value.connectionForm.migratedName;
      connections = [migrated];
      legacyDatabase = str((legacy as Record<string, unknown>).database);
    } else {
      connections = [];
    }
  }

  let active: ActiveTarget | null = null;
  if (legacyDatabase !== null) {
    active = { connectionId: connections[0].id, database: legacyDatabase };
  } else {
    const a = parse(storage.getItem(ACTIVE_KEY));
    if (a && typeof a === "object") {
      const r = a as Record<string, unknown>;
      const connectionId = str(r.connectionId);
      // 削除済みの接続先を指していたら使わない
      if (connections.some((c) => c.id === connectionId)) active = { connectionId, database: str(r.database) };
    }
  }
  return { connections, active };
}
