import type * as rdfjs from "@rdfjs/types";
import type { AnySyncSqliteHandle } from "@/sqlite/any-sync-sqlite-handle.ts";
import { rollbackAfter } from "@/sqlite/rollback-after.ts";
import {
  quadFromPayloadJson,
  quadToPayloadJson,
} from "@/sqlite/rdfjs-store/quad-payload.ts";
import {
  SQLITE_QUAD_ID_INDEX,
  SQLITE_QUADS_INDEXES,
  SQLITE_QUADS_TABLE_DDL,
} from "@/sqlite/rdfjs-store/sqlite-quads-ddl.ts";
import {
  quadIdOf,
  quadKeyFor,
} from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";

/**
 * QUADS_SCHEMA_VERSION is the quads table's layout version, kept in the
 * `worlds_schema_version` table under the name `quads`. Version 1 keys rows by
 * the engine's termKey, which escapes `\` and `|` in term values; tables
 * without a version row predate it. Version 2 adds `quad_id`, each quad's
 * content hash, which provenance looks quads up by; it is NULL for a quad the
 * hash cannot address.
 */
export const QUADS_SCHEMA_VERSION = 2;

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
      `${SQLITE_QUADS_TABLE_DDL};` +
      SQLITE_QUADS_INDEXES.map((ddl) => `${ddl};`).join("") +
      // Retire the old single-column indexes only after their replacements exist.
      "DROP INDEX IF EXISTS idx_quads_pkey;" +
      "DROP INDEX IF EXISTS idx_quads_okey;" +
      "CREATE TABLE IF NOT EXISTS worlds_schema_version (" +
      "  name TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;",
  );
  if (quadsVersion(db) < QUADS_SCHEMA_VERSION) {
    // A new, empty table only needs its version recorded.
    const empty = !db.prepare("SELECT 1 FROM quads LIMIT 1").get();
    if (empty && hasQuadIdColumn(db)) setQuadsVersion(db);
    else migrateQuads(db);
  }
  db.exec(SQLITE_QUAD_ID_INDEX);
}

/** hasQuadIdColumn says whether the quads table has its `quad_id` column yet. */
function hasQuadIdColumn(db: AnySyncSqliteHandle): boolean {
  const columns = db.prepare("PRAGMA table_info(quads)").all() as {
    name: string;
  }[];
  return columns.some((column) => column.name === "quad_id");
}

/** migrateQuads brings an older table up to QUADS_SCHEMA_VERSION in one transaction. */
function migrateQuads(db: AnySyncSqliteHandle): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    // Another process may have migrated while this one waited for the lock.
    const version = quadsVersion(db);
    if (version < 1) rekeyQuads(db);
    if (version < 2) addQuadIds(db);
    setQuadsVersion(db);
    db.exec("COMMIT");
  } catch (error) {
    throw rollbackAfter(db, error);
  }
}

/** QUAD_ID_PAGE_SIZE is how many rows addQuadIds reads at a time. */
const QUAD_ID_PAGE_SIZE = 500;

/**
 * addQuadIds adds the `quad_id` column if it is missing and fills it in,
 * reading the rows a page at a time by rowid so a large table is never held
 * in memory at once. It runs inside migrateQuads's transaction.
 */
function addQuadIds(db: AnySyncSqliteHandle): void {
  if (!hasQuadIdColumn(db)) {
    db.exec("ALTER TABLE quads ADD COLUMN quad_id TEXT");
  }
  const page = db.prepare(
    "SELECT rowid, payload FROM quads WHERE rowid > ? AND quad_id IS NULL" +
      " ORDER BY rowid LIMIT ?",
  );
  const update = db.prepare("UPDATE quads SET quad_id = ? WHERE rowid = ?");
  let after: number | bigint = 0;
  for (;;) {
    const rows = page.all(after, QUAD_ID_PAGE_SIZE) as {
      rowid: number | bigint;
      payload: string;
    }[];
    for (const row of rows) {
      const quadId = quadIdOf(quadFromPayloadJson(row.payload));
      if (quadId !== null) update.run(quadId, row.rowid);
    }
    if (rows.length < QUAD_ID_PAGE_SIZE) return;
    after = rows.at(-1)!.rowid;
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
 * rekeyQuads rewrites the rows whose keys the termKey escape changed. Every
 * other row is left as it is. All old rows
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
}

/** setQuadsVersion records QUADS_SCHEMA_VERSION for the quads table. */
function setQuadsVersion(db: AnySyncSqliteHandle): void {
  db.prepare(
    "INSERT OR REPLACE INTO worlds_schema_version (name, version) VALUES ('quads', ?)",
  ).run(QUADS_SCHEMA_VERSION);
}
