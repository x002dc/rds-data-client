import type { CellValue, QueryResult } from "./api";
import { quoteIdentifier, quoteLiteral, str, strOrNull, type TableEntry } from "./catalog";
import type { Dialect } from "./sql";

/**
 * テーブル定義（カラム・インデックス・外部キー・CREATE 文）を取得する SQL と、その結果の読み取り。
 * どの SQL も読み取りだけを行う。テーブルは、接続時に指定したデータベースの中から探す。
 * - MySQL: information_schema と SHOW CREATE TABLE
 * - PostgreSQL: pg_catalog。CREATE 文を出す命令がないので、カタログから組み立てる
 */

export interface DefinitionColumn {
  name: string;
  type: string;
  nullable: boolean;
  /** 既定値の式。なければ null。 */
  default: string | null;
  primaryKey: boolean;
  /** auto_increment や IDENTITY など。なければ空。 */
  extra: string;
  comment: string;
}

export interface DefinitionIndex {
  name: string;
  /** 対象のカラム（式のインデックスは式）をカンマでつないだもの。 */
  columns: string;
  unique: boolean;
  primary: boolean;
  /** BTREE や btree など。 */
  method: string;
}

export interface DefinitionForeignKey {
  name: string;
  columns: string;
  /** 参照先のテーブル。別のデータベース（スキーマ）なら、その名前も付ける。 */
  refTable: string;
  refColumns: string;
  onUpdate: string;
  onDelete: string;
}

export interface TableDefinition {
  columns: DefinitionColumn[];
  indexes: DefinitionIndex[];
  foreignKeys: DefinitionForeignKey[];
  /** CREATE 文。 */
  ddl: string;
  /** CREATE 文についての注意（PostgreSQL では組み立てたものであること）。なければ null。文言は表示するときに `msg.definition.table` から引く。 */
  ddlNote: "postgresDdlNote" | null;
}

/** PostgreSQL のテーブルの oid。見つからなければ NULL。 */
function pgRelation(table: TableEntry): string {
  return (
    "(SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace" +
    ` WHERE n.nspname = ${quoteLiteral(table.schema, "postgresql")} AND c.relname = ${quoteLiteral(table.name, "postgresql")})`
  );
}

/** PostgreSQL で、カラム番号の配列（`conkey` など）をカラム名のカンマ区切りにする式。 */
const pgColumnNames = (keys: string, relation: string) =>
  "array_to_string(ARRAY(SELECT a.attname FROM unnest(" +
  keys +
  ") WITH ORDINALITY u(attnum, ord) JOIN pg_attribute a ON a.attrelid = " +
  relation +
  " AND a.attnum = u.attnum ORDER BY u.ord), ', ')";

/** テーブル定義を取得する SQL。キーごとに 1 回ずつ実行する。 */
export function definitionQueries(table: TableEntry, dialect: Dialect): Record<string, string> {
  if (dialect === "mysql") {
    const name = quoteLiteral(table.name, "mysql");
    const where = `TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${name}`;
    return {
      columns:
        "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY, EXTRA, COLUMN_COMMENT" +
        ` FROM information_schema.COLUMNS WHERE ${where} ORDER BY ORDINAL_POSITION`,
      indexes:
        "SELECT INDEX_NAME, NON_UNIQUE, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ', '), INDEX_TYPE" +
        ` FROM information_schema.STATISTICS WHERE ${where}` +
        " GROUP BY INDEX_NAME, NON_UNIQUE, INDEX_TYPE ORDER BY INDEX_NAME <> 'PRIMARY', INDEX_NAME",
      foreignKeys:
        "SELECT k.CONSTRAINT_NAME, GROUP_CONCAT(k.COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ', ')," +
        " k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME," +
        " GROUP_CONCAT(k.REFERENCED_COLUMN_NAME ORDER BY k.ORDINAL_POSITION SEPARATOR ', '), r.UPDATE_RULE, r.DELETE_RULE," +
        " DATABASE()" +
        " FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r" +
        " ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME" +
        ` WHERE k.TABLE_SCHEMA = DATABASE() AND k.TABLE_NAME = ${name} AND k.REFERENCED_TABLE_NAME IS NOT NULL` +
        " GROUP BY k.CONSTRAINT_NAME, k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, r.UPDATE_RULE, r.DELETE_RULE" +
        " ORDER BY k.CONSTRAINT_NAME",
      ddl: `SHOW CREATE TABLE ${quoteIdentifier(table.name, "mysql")}`,
    };
  }
  const rel = pgRelation(table);
  return {
    // 種類（r: テーブル、p: パーティションテーブル、v: ビュー、m: マテリアライズドビュー）、ビューの定義、テーブルのコメント
    relation:
      "SELECT c.relkind::text, CASE WHEN c.relkind IN ('v', 'm') THEN pg_get_viewdef(c.oid, true) END," +
      ` obj_description(c.oid, 'pg_class') FROM pg_class c WHERE c.oid = ${rel}`,
    columns:
      "SELECT a.attname, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull, pg_get_expr(d.adbin, d.adrelid)," +
      " EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY (i.indkey))," +
      " a.attidentity::text, col_description(a.attrelid, a.attnum)" +
      " FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum" +
      ` WHERE a.attrelid = ${rel} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    // 最後の列は、制約（主キー・一意・排他）のためのインデックスか（CREATE 文では制約として書くので、CREATE INDEX は出さない）
    indexes:
      "SELECT ic.relname, i.indisunique, i.indisprimary, am.amname," +
      " array_to_string(ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnatts) k ORDER BY k), ', ')," +
      " pg_get_indexdef(i.indexrelid)," +
      " EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conrelid = i.indrelid AND con.conindid = i.indexrelid AND con.contype IN ('p', 'u', 'x'))" +
      " FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam" +
      ` WHERE i.indrelid = ${rel} ORDER BY i.indisprimary DESC, ic.relname`,
    foreignKeys:
      `SELECT con.conname, ${pgColumnNames("con.conkey", "con.conrelid")}, con.confrelid::regclass::text,` +
      ` ${pgColumnNames("con.confkey", "con.confrelid")}, con.confupdtype::text, con.confdeltype::text` +
      ` FROM pg_constraint con WHERE con.conrelid = ${rel} AND con.contype = 'f' ORDER BY con.conname`,
    constraints:
      "SELECT con.conname, pg_get_constraintdef(con.oid) FROM pg_constraint con" +
      ` WHERE con.conrelid = ${rel}` +
      " ORDER BY CASE con.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'f' THEN 2 ELSE 3 END, con.conname",
  };
}

/** 真偽値。Data API は MySQL の数値や PostgreSQL の真偽値で返す。 */
const bool = (v: CellValue | undefined): boolean => v === true || v === 1 || v === "1" || v === "t" || v === "true";

/** PostgreSQL の外部キーの動作（confupdtype / confdeltype）。 */
const PG_FK_ACTIONS: Record<string, string> = {
  a: "NO ACTION",
  r: "RESTRICT",
  c: "CASCADE",
  n: "SET NULL",
  d: "SET DEFAULT",
};

const PG_IDENTITY: Record<string, string> = {
  a: "GENERATED ALWAYS AS IDENTITY",
  d: "GENERATED BY DEFAULT AS IDENTITY",
};

/** 文字列のリテラル（CREATE 文に書くコメント用。表示するだけなので `'` を重ねるだけ）。 */
const pgString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * `definitionQueries` の結果を読み取る。テーブルが見つからなければ null を返す。
 * `results` は `definitionQueries` と同じキーで、それぞれの実行結果を入れる。
 */
export function parseDefinition(
  table: TableEntry,
  dialect: Dialect,
  results: Record<string, QueryResult>,
): TableDefinition | null {
  return dialect === "mysql" ? parseMysql(results) : parsePostgres(table, results);
}

function parseMysql(results: Record<string, QueryResult>): TableDefinition | null {
  const ddl = str(results.ddl.rows[0]?.[1]);
  if (results.columns.rows.length === 0 && !ddl) return null;
  return {
    columns: results.columns.rows.map((r) => ({
      name: str(r[0]),
      type: str(r[1]),
      nullable: str(r[2]) === "YES",
      default: strOrNull(r[3]),
      primaryKey: str(r[4]) === "PRI",
      extra: str(r[5]),
      comment: str(r[6]),
    })),
    indexes: results.indexes.rows.map((r) => ({
      name: str(r[0]),
      columns: str(r[2]),
      unique: !bool(r[1]),
      primary: str(r[0]) === "PRIMARY",
      method: str(r[3]),
    })),
    foreignKeys: results.foreignKeys.rows.map((r) => ({
      name: str(r[0]),
      columns: str(r[1]),
      refTable: str(r[2]) && str(r[2]) !== str(r[7]) ? `${str(r[2])}.${str(r[3])}` : str(r[3]),
      refColumns: str(r[4]),
      onUpdate: str(r[5]),
      onDelete: str(r[6]),
    })),
    ddl,
    ddlNote: null,
  };
}

function parsePostgres(table: TableEntry, results: Record<string, QueryResult>): TableDefinition | null {
  const relation = results.relation.rows[0];
  if (!relation) return null;
  const [kind, viewDef, tableComment] = [str(relation[0]), str(relation[1]), str(relation[2])];
  const columns = results.columns.rows.map((r) => ({
    name: str(r[0]),
    type: str(r[1]),
    nullable: bool(r[2]),
    default: strOrNull(r[3]),
    primaryKey: bool(r[4]),
    extra: PG_IDENTITY[str(r[5])] ?? "",
    comment: str(r[6]),
  }));
  const indexes = results.indexes.rows.map((r) => ({
    name: str(r[0]),
    columns: str(r[4]),
    unique: bool(r[1]),
    primary: bool(r[2]),
    method: str(r[3]),
    definition: str(r[5]),
    forConstraint: bool(r[6]),
  }));
  const foreignKeys = results.foreignKeys.rows.map((r) => ({
    name: str(r[0]),
    columns: str(r[1]),
    refTable: str(r[2]),
    refColumns: str(r[3]),
    onUpdate: PG_FK_ACTIONS[str(r[4])] ?? str(r[4]),
    onDelete: PG_FK_ACTIONS[str(r[5])] ?? str(r[5]),
  }));
  const constraints = results.constraints.rows.map((r) => ({ name: str(r[0]), definition: str(r[1]) }));

  const q = (name: string) => quoteIdentifier(name, "postgresql");
  const qualified = `${q(table.schema)}.${q(table.name)}`;
  const lines: string[] = [];
  if (kind === "v" || kind === "m") {
    // ビューの定義は、末尾にセミコロンが付いている
    const body = viewDef.trim();
    lines.push(`CREATE ${kind === "m" ? "MATERIALIZED VIEW" : "VIEW"} ${qualified} AS`, body.endsWith(";") ? body : `${body};`);
  } else {
    const items = [
      ...columns.map((c) =>
        [
          `    ${q(c.name)} ${c.type}`,
          c.extra,
          c.nullable || c.extra ? "" : "NOT NULL",
          c.default === null ? "" : `DEFAULT ${c.default}`,
        ]
          .filter(Boolean)
          .join(" "),
      ),
      ...constraints.map((c) => `    CONSTRAINT ${q(c.name)} ${c.definition}`),
    ];
    lines.push(`CREATE TABLE ${qualified} (`, items.join(",\n"), ");");
  }
  for (const index of indexes) if (!index.forConstraint) lines.push(`${index.definition};`);
  if (tableComment) lines.push(`COMMENT ON ${kind === "v" ? "VIEW" : "TABLE"} ${qualified} IS ${pgString(tableComment)};`);
  for (const c of columns) if (c.comment) lines.push(`COMMENT ON COLUMN ${qualified}.${q(c.name)} IS ${pgString(c.comment)};`);
  const ddl = lines.join("\n");

  return {
    columns,
    indexes: indexes.map(({ definition: _definition, forConstraint: _forConstraint, ...index }) => index),
    foreignKeys,
    ddl,
    ddlNote: "postgresDdlNote",
  };
}
