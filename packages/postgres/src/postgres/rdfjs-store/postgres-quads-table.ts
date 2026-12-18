import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import {
  fromQuadRow,
  type QuadRow,
  toQuadRow,
} from "@/postgres/rdfjs-store/quad-record.ts";

/**
 * QUADS_SCHEMA_VERSION is the quads table's layout version, kept in the
 * `worlds_schema_version` table under the quads table's name. Version 1 keys
 * rows by the engine's termKey, which escapes `\` and `|` in term values;
 * tables without a version row predate it.
 */
export const QUADS_SCHEMA_VERSION = 1;

/** REKEY_PAGE_SIZE is how many candidate rows one re-key read loads. */
const REKEY_PAGE_SIZE = 500;

/** Tx is the transaction-scoped SQL surface `PostgresSql.begin` passes. */
type Tx = Pick<PostgresSql, "unsafe">;

/**
 * ensurePostgresQuadsTable creates the quads table and its indexes if they are
 * missing, then brings an older table up to QUADS_SCHEMA_VERSION.
 */
export async function ensurePostgresQuadsTable(
  sql: PostgresSql,
  table: string,
): Promise<void> {
  await sql.unsafe(
    `CREATE TABLE IF NOT EXISTS ${table} (skey TEXT NOT NULL, pkey TEXT NOT NULL,` +
      " okey TEXT NOT NULL, gkey TEXT NOT NULL, payload JSONB NOT NULL," +
      " PRIMARY KEY (skey, pkey, okey, gkey))",
  );
  for (const column of ["pkey", "okey", "gkey"]) {
    await sql.unsafe(
      `CREATE INDEX IF NOT EXISTS idx_${table}_${column} ON ${table} (${column})`,
    );
  }
  await sql.unsafe(
    "CREATE TABLE IF NOT EXISTS worlds_schema_version" +
      " (name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
  );
  if ((await quadsVersion(sql, table)) >= QUADS_SCHEMA_VERSION) return;
  await sql.begin(async (tx) => {
    await tx.unsafe(
      "INSERT INTO worlds_schema_version (name, version) VALUES ($1, 0)" +
        " ON CONFLICT (name) DO NOTHING",
      [table],
    );
    // FOR UPDATE makes a second process wait here, then see the new version.
    if ((await quadsVersion(tx, table, true)) >= QUADS_SCHEMA_VERSION) return;
    await rekeyQuads(tx, table);
    await tx.unsafe(
      "UPDATE worlds_schema_version SET version = $2 WHERE name = $1",
      [table, QUADS_SCHEMA_VERSION],
    );
  });
}

/** quadsVersion reads a quads table's version; 0 when none is recorded. */
async function quadsVersion(
  sql: Tx,
  table: string,
  lock = false,
): Promise<number> {
  const rows = await sql.unsafe<{ version: number }>(
    "SELECT version FROM worlds_schema_version WHERE name = $1" +
      (lock ? " FOR UPDATE" : ""),
    [table],
  );
  return Number(rows[0]?.version ?? 0);
}

/**
 * rekeyQuads rewrites the rows whose keys the termKey escape changed. It
 * deletes the old rows a page at a time and writes the new ones at the end,
 * since one row's new key can be another row's old key. Only a payload
 * holding `|` or `\` can hold a term value with those characters, so every
 * other row is left as it is.
 */
async function rekeyQuads(tx: Tx, table: string): Promise<void> {
  const moved: QuadRow[] = [];
  let cursor: string[] = [];
  for (;;) {
    const rows = await tx.unsafe<QuadRow>(
      `SELECT skey, pkey, okey, gkey, payload FROM ${table}` +
        " WHERE (strpos(payload::text, '|') > 0 OR strpos(payload::text, chr(92)) > 0)" +
        (cursor.length
          ? " AND (skey, pkey, okey, gkey) > ($1, $2, $3, $4)"
          : "") +
        ` ORDER BY skey, pkey, okey, gkey LIMIT ${REKEY_PAGE_SIZE}`,
      cursor,
    );
    for (const row of rows) {
      const next = await removeIfMoved(tx, table, row);
      if (next) moved.push(next);
    }
    if (rows.length < REKEY_PAGE_SIZE) break;
    const last = rows[rows.length - 1]!;
    cursor = [last.skey, last.pkey, last.okey, last.gkey];
  }
  for (const row of moved) {
    await tx.unsafe(
      `INSERT INTO ${table} (skey, pkey, okey, gkey, payload)` +
        " VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT DO NOTHING",
      [row.skey, row.pkey, row.okey, row.gkey, row.payload],
    );
  }
}

/**
 * removeIfMoved deletes a row whose current key differs from its stored one,
 * and returns the row to write in its place.
 */
async function removeIfMoved(
  tx: Tx,
  table: string,
  row: QuadRow,
): Promise<QuadRow | undefined> {
  const next = toQuadRow(fromQuadRow(row));
  const old = [row.skey, row.pkey, row.okey, row.gkey];
  const key = [next.skey, next.pkey, next.okey, next.gkey];
  if (key.every((part, i) => part === old[i])) return undefined;
  await tx.unsafe(
    `DELETE FROM ${table} WHERE skey = $1 AND pkey = $2 AND okey = $3 AND gkey = $4`,
    old,
  );
  return next;
}
