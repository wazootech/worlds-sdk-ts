import type * as rdfjs from "@rdfjs/types";
import type { AnySyncSqliteHandle } from "@/sqlite/any-sync-sqlite-handle.ts";
import { rollbackAfter } from "@/sqlite/rollback-after.ts";
import {
  quadFromPayloadJson,
  quadToPayloadJson,
} from "@/sqlite/rdfjs-store/quad-payload.ts";
import { quadKeyFor } from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";

/**
 * QUADS_SCHEMA_VERSION is the quads table's layout version, kept in the
 * `worlds_schema_version` table under the name `quads`. Version 1 keys rows by
 * the engine's termKey, which escapes `\` and `|` in term values; tables
 * without a version row predate it.
 */
export const QUADS_SCHEMA_VERSION = 1;

/**
 * RESERVED selects the rows whose keys may have changed. Only a payload holding
 * `|` or `\` can hold a term value with those characters (JSON writes U+0000
 * as `\u0000`).
 */
const RESERVED = "instr(payload, '|') > 0 OR instr(payload, char(92)) > 0";

/** StoredRow is a quads row as SQLite returns it. */
interface StoredRow {
  skey: string;
  pkey: string;
  okey: string;
  gkey: string;
  payload: string;
}

/**
 * ensureSqliteQuadsTable creates the quads table and its indexes if they are
 * missing, then brings older tables up to QUADS_SCHEMA_VERSION.
 */
export function ensureSqliteQuadsTable(db: AnySyncSqliteHandle): void {
  // busy_timeout goes first: switching to WAL takes an exclusive lock, and
  // without a timeout already set, a second process opening the same new
  // database fails at once with "database is locked" instead of waiting.
  db.exec(
    "PRAGMA busy_timeout = 5000;" +
      "PRAGMA journal_mode = WAL;" +
      "CREATE TABLE IF NOT EXISTS quads (" +
      "  skey TEXT NOT NULL," +
      "  pkey TEXT NOT NULL," +
      "  okey TEXT NOT NULL," +
      "  gkey TEXT NOT NULL," +
      "  payload TEXT NOT NULL," +
      "  PRIMARY KEY (skey, pkey, okey, gkey)" +
      ") STRICT;" +
      "CREATE INDEX IF NOT EXISTS idx_quads_pkey ON quads (pkey);" +
      "CREATE INDEX IF NOT EXISTS idx_quads_okey ON quads (okey);" +
      "CREATE INDEX IF NOT EXISTS idx_quads_gkey ON quads (gkey);" +
      "CREATE TABLE IF NOT EXISTS worlds_schema_version (" +
      "  name TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;",
  );
  if (quadsVersion(db) >= QUADS_SCHEMA_VERSION) return;
  // A table with no such row only needs its version recorded.
  if (!db.prepare(`SELECT 1 FROM quads WHERE ${RESERVED} LIMIT 1`).get()) {
    return setQuadsVersion(db);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    // Another process may have migrated while this one waited for the lock.
    if (quadsVersion(db) < QUADS_SCHEMA_VERSION) rekeyQuads(db);
    db.exec("COMMIT");
  } catch (error) {
    throw rollbackAfter(db, error);
  }
}

/** quadsVersion reads the quads table's version; 0 when none is recorded. */
function quadsVersion(db: AnySyncSqliteHandle): number {
  const row = db
    .prepare("SELECT version FROM worlds_schema_version WHERE name = 'quads'")
    .get() as { version: number | bigint } | undefined;
  return Number(row?.version ?? 0);
}

/**
 * rekeyQuads rewrites the rows whose keys the termKey escape changed, then
 * records QUADS_SCHEMA_VERSION. Every other row is left as it is. All old rows
 * go before any new one is written, since one row's new key can be another
 * row's old key.
 */
function rekeyQuads(db: AnySyncSqliteHandle): void {
  const rows = db
    .prepare(
      "SELECT skey, pkey, okey, gkey, payload FROM quads" +
        ` WHERE ${RESERVED}`,
    )
    .all() as StoredRow[];
  const remove = db.prepare(
    "DELETE FROM quads WHERE skey = ? AND pkey = ? AND okey = ? AND gkey = ?",
  );
  const insert = db.prepare(
    "INSERT OR REPLACE INTO quads (skey, pkey, okey, gkey, payload)" +
      " VALUES (?, ?, ?, ?, ?)",
  );
  const moved: rdfjs.Quad[] = [];
  for (const row of rows) {
    const quad = quadFromPayloadJson(row.payload);
    const old = [row.skey, row.pkey, row.okey, row.gkey];
    if (quadKeyFor(quad).every((part, i) => part === old[i])) continue;
    remove.run(...old);
    moved.push(quad);
  }
  for (const quad of moved) {
    insert.run(...quadKeyFor(quad), quadToPayloadJson(quad));
  }
  setQuadsVersion(db);
}

/** setQuadsVersion records QUADS_SCHEMA_VERSION for the quads table. */
function setQuadsVersion(db: AnySyncSqliteHandle): void {
  db.prepare(
    "INSERT OR REPLACE INTO worlds_schema_version (name, version) VALUES ('quads', ?)",
  ).run(QUADS_SCHEMA_VERSION);
}
