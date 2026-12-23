import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { SEARCH_BROKEN, SETUP_TABLE } from "./d1-schema-setup.ts";
import { d1SearchStatements } from "./d1-schema-statements.ts";
import { SEARCH_REPAIR, SEARCH_UNFILLED } from "./d1-search-index-state.ts";

/** True when the index does not cover every chunk. It reads each chunk twice. */
const INCOMPLETE = `((SELECT COUNT(*) FROM chunks) <> (SELECT COUNT(*) FROM chunks_fts_docsize) OR ${SEARCH_UNFILLED})`;

const TRIGGERS =
  "(SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name IN ('chunks_ai', 'chunks_ad'))";

/**
 * The pause after try number `version`, counted from 0: 1, 2, 4, 8, then 10
 * minutes. D1 stops a statement after 30 seconds, so a try is over by then.
 */
const PAUSE = "'-' || MIN(10, 1 << MIN(version, 4)) || ' minutes'";

/**
 * isD1SearchIndexWhole looks for the index, its triggers and a row for every
 * chunk. Only setup calls it, because of what it reads.
 */
export async function isD1SearchIndexWhole(
  connection: D1ConnectionDriver,
): Promise<boolean> {
  try {
    const { rows } = await connection.execute({
      sql: `SELECT 1 WHERE ${TRIGGERS} = 2 AND NOT ${INCOMPLETE}`,
    });
    return rows.length > 0;
  } catch (error) {
    if (/no such table: chunks_fts/.test(String(error))) return false;
    throw error;
  }
}

/**
 * isD1SearchUsable is the quick check that goes with every search. A search on
 * an index with gaps gives no error, only fewer results.
 */
export async function isD1SearchUsable(
  connection: D1ConnectionDriver,
): Promise<boolean> {
  try {
    const { rows } = await connection.execute({
      sql: `SELECT 1 WHERE NOT ${SEARCH_BROKEN}`,
    });
    return rows.length > 0;
  } catch {
    // Setup looks closer, and reports what is wrong.
    return false;
  }
}

/**
 * repairD1SearchIndex creates what is missing of the index and fills it, and
 * reports whether search can be used. It returns false while another isolate
 * is at it, and in the pause after a failed try.
 *
 * With chunks to index, all of it is one batch: the index is never there
 * without its content, and a failure leaves the database as it was. The batch
 * also deletes the mark of the repair, so the mark tells whether a batch
 * without a reply was done.
 */
export async function repairD1SearchIndex(
  connection: D1ConnectionDriver,
  schemaBuilder: D1SchemaBuilder,
): Promise<boolean> {
  const [createIndex, ...createTriggers] = d1SearchStatements(schemaBuilder);
  const statements = [
    { sql: createIndex! },
    // Looks once more, so that an isolate that comes late writes nothing.
    {
      sql: `INSERT INTO chunks_fts(chunks_fts) SELECT 'rebuild' WHERE ${TRIGGERS} < 2 OR ${INCOMPLETE}`,
    },
    ...createTriggers.map((sql) => ({ sql })),
    {
      sql: `DELETE FROM ${SETUP_TABLE} WHERE variant = ?`,
      args: [SEARCH_REPAIR],
    },
  ];

  const { rows } = await connection.execute({
    sql: "SELECT 1 FROM chunks LIMIT 1",
  });
  if (rows.length === 0) {
    // Nothing to fill. One by one, like the rest of a new database's setup.
    for (const statement of statements) await connection.execute(statement);
    return true;
  }
  if (!(await claimRepair(connection))) return false;
  try {
    await connection.batch(statements);
    return true;
  } catch {
    return await isRepairDone(connection);
  }
}

/**
 * claimRepair lets one isolate through, and nobody else until the pause is over.
 *
 * There can be two marks: 0.16.10 adds one with version 0 beside ours. Only the
 * highest is raised, as the version is part of the key, and the other deleted.
 */
async function claimRepair(connection: D1ConnectionDriver): Promise<boolean> {
  const again = await connection.execute({
    sql:
      `UPDATE ${SETUP_TABLE} SET version = version + 1, completed_at = datetime('now')` +
      ` WHERE variant = ?1 AND version = (SELECT MAX(version) FROM ${SETUP_TABLE} WHERE variant = ?1)` +
      ` AND (SELECT MAX(completed_at) FROM ${SETUP_TABLE} WHERE variant = ?1) < datetime('now', ${PAUSE})` +
      " RETURNING variant, version",
    args: [SEARCH_REPAIR],
  });
  if (again.rows.length > 0) {
    await connection.execute({
      sql: `DELETE FROM ${SETUP_TABLE} WHERE variant = ? AND version < ?`,
      args: [SEARCH_REPAIR, again.rows[0]!.version],
    });
    return true;
  }
  const first = await connection.execute({
    sql:
      `INSERT INTO ${SETUP_TABLE} (variant, version) SELECT ?1, 0` +
      ` WHERE NOT EXISTS (SELECT 1 FROM ${SETUP_TABLE} WHERE variant = ?1) RETURNING variant`,
    args: [SEARCH_REPAIR],
  });
  return first.rows.length > 0;
}

async function isRepairDone(connection: D1ConnectionDriver): Promise<boolean> {
  try {
    const { rows } = await connection.execute({
      sql: `SELECT 1 FROM ${SETUP_TABLE} WHERE variant = ?`,
      args: [SEARCH_REPAIR],
    });
    return rows.length === 0;
  } catch {
    return false;
  }
}
