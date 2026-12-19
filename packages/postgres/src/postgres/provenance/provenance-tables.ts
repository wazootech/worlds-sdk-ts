import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/** Tx is the transaction-scoped SQL surface `PostgresSql.begin` passes. */
export type Tx = Pick<PostgresSql, "unsafe">;

/**
 * PROVENANCE_SCHEMA_VERSION is the provenance tables' layout version, kept in
 * `worlds_schema_version` under the records table's name.
 */
export const PROVENANCE_SCHEMA_VERSION = 1;

/** ProvenanceTables names the three tables that hold one world's provenance. */
export interface ProvenanceTables {
  /** quads is the world's quads table. */
  quads: string;

  /** records holds the provenance records, append-only, in `record_id` order. */
  records: string;

  /**
   * state is a one-row table with the history start mark. A commit locks its
   * row, so commits of one world run one at a time across processes.
   */
  state: string;

  /** removed keeps the text of each fact removed while history is on. */
  removed: string;
}

/** MAX_IDENTIFIER_BYTES is Postgres's limit; a longer name is cut short silently. */
const MAX_IDENTIFIER_BYTES = 63;

/**
 * provenanceTables names the provenance tables of a quads table, with the
 * suffixes the SQL stores' tables have. It throws when a name would pass
 * Postgres's 63-byte limit, since a cut name can clash with another.
 */
export function provenanceTables(quads: string): ProvenanceTables {
  const tables = {
    quads,
    records: `${quads}_provenance`,
    state: `${quads}_history_start`,
    removed: `${quads}_history_removed`,
  };
  const bytes = new TextEncoder().encode(tables.removed).length;
  if (bytes > MAX_IDENTIFIER_BYTES) {
    throw new RangeError(
      `Quads table name ${JSON.stringify(quads)} is too long for provenance:` +
        ` ${tables.removed} is ${bytes} bytes, over Postgres's 63 bytes.`,
    );
  }
  return tables;
}

/** buildProvenanceDdl returns the statements that create the tables. */
function buildProvenanceDdl(tables: ProvenanceTables): string[] {
  const { records, state, removed } = tables;
  return [
    `CREATE TABLE IF NOT EXISTS ${records} (record_id BIGSERIAL PRIMARY KEY,` +
      " quad_id TEXT NOT NULL, type TEXT NOT NULL, recorded_at TEXT NOT NULL," +
      " writer TEXT, source TEXT, supersedes_quad_id TEXT, commit_id TEXT)",
    // Postgres names the indexes, so a long table name cannot make them clash.
    `CREATE INDEX ON ${records} (quad_id)`,
    `CREATE INDEX ON ${records}` +
      " (supersedes_quad_id) WHERE supersedes_quad_id IS NOT NULL",
    `CREATE TABLE IF NOT EXISTS ${state} (id INTEGER PRIMARY KEY CHECK (id = 1),` +
      " started_at TEXT, from_record BIGINT)",
    `INSERT INTO ${state} (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
    `CREATE TABLE IF NOT EXISTS ${removed} (quad_id TEXT PRIMARY KEY,` +
      " payload JSONB NOT NULL)",
  ];
}

/**
 * ensurePostgresProvenanceTables creates the provenance tables once. Run it
 * after ensurePostgresQuadsTable, which creates `worlds_schema_version`. Two
 * processes opening at once both insert the version row; the second waits on
 * the first's row lock, then sees the tables are there.
 */
export async function ensurePostgresProvenanceTables(
  sql: PostgresSql,
  tables: ProvenanceTables,
): Promise<void> {
  if ((await version(sql, tables.records)) >= PROVENANCE_SCHEMA_VERSION) {
    return;
  }
  await sql.begin(async (tx) => {
    await tx.unsafe(
      "INSERT INTO worlds_schema_version (name, version) VALUES ($1, 0)" +
        " ON CONFLICT (name) DO NOTHING",
      [tables.records],
    );
    if ((await version(tx, tables.records, true)) >= PROVENANCE_SCHEMA_VERSION)
      return;
    for (const statement of buildProvenanceDdl(tables)) {
      await tx.unsafe(statement);
    }
    await tx.unsafe(
      "UPDATE worlds_schema_version SET version = $2 WHERE name = $1",
      [tables.records, PROVENANCE_SCHEMA_VERSION],
    );
  });
}

/** version reads a table's layout version; 0 when none is recorded. */
async function version(sql: Tx, name: string, lock = false): Promise<number> {
  const rows = await sql.unsafe<{ version: number }>(
    "SELECT version FROM worlds_schema_version WHERE name = $1" +
      (lock ? " FOR UPDATE" : ""),
    [name],
  );
  return Number(rows[0]?.version ?? 0);
}

/** HistoryMark is the state row: the history start mark, or nulls while history is off. */
export interface HistoryMark {
  started_at: string | null;

  /** from_record is the last record_id before history started. */
  from_record: string | number | null;
}

/**
 * lockWorld locks the world's state row until the transaction ends and
 * returns the history mark. Every commit, history call and erase takes it
 * first, so they see each other's writes whole.
 */
export async function lockWorld(
  tx: Tx,
  tables: ProvenanceTables,
): Promise<HistoryMark> {
  const rows = await tx.unsafe<HistoryMark>(
    `SELECT started_at, from_record FROM ${tables.state} WHERE id = 1 FOR UPDATE`,
  );
  return rows[0] ?? { started_at: null, from_record: null };
}
