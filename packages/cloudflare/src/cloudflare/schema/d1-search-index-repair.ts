import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { listD1SchemaObjects } from "./d1-schema-loss.ts";
import { SETUP_TABLE, SETUP_TABLE_SQL } from "./d1-schema-setup.ts";

/** True when the index does not cover every chunk. chunks_fts_docsize has a row per indexed chunk. */
const INCOMPLETE =
  "(SELECT COUNT(*) FROM chunks) <> (SELECT COUNT(*) FROM chunks_fts_docsize)";

/** The row in the setup table that one isolate holds while it rebuilds. */
const CLAIM = "search-index-rebuild";

/**
 * claimD1SearchIndexRebuild reports whether the caller has to fill `chunks_fts`
 * after setup created what was missing. That is so when the index or one of
 * its triggers is gone, or when it covers only some of the chunks.
 *
 * A rebuild rewrites the index of every world in the database, so one isolate
 * claims it, and the others fail until it is done. After a failure nobody
 * tries again for 10 minutes.
 */
export async function claimD1SearchIndexRebuild(
  connection: D1ConnectionDriver,
  objects: ReadonlySet<string>,
): Promise<boolean> {
  if (!(await needsRebuild(connection, objects))) return false;
  await connection.execute({ sql: SETUP_TABLE_SQL });
  const claim = await connection.execute({
    sql:
      `INSERT INTO ${SETUP_TABLE} (variant, version) VALUES (?, 0)` +
      " ON CONFLICT DO UPDATE SET completed_at = datetime('now')" +
      " WHERE completed_at < datetime('now', '-10 minutes') RETURNING variant",
    args: [CLAIM],
  });
  if (claim.rows.length === 0) {
    const now = await listD1SchemaObjects(connection);
    if (!(await needsRebuild(connection, now))) return false;
    throw new Error(
      "The D1 search index is being rebuilt. Try again in a few minutes.",
    );
  }
  // Finished setups are finished no more: a rebuild that stops must not look done.
  await connection.execute({
    sql: `DELETE FROM ${SETUP_TABLE} WHERE variant <> ?`,
    args: [CLAIM],
  });
  return true;
}

/**
 * rebuildD1SearchIndex fills the claimed index. The statement looks once more
 * before it writes, so an isolate that claimed late writes nothing. If it
 * fails, the index is dropped: a missing index is noticed, an empty one is not.
 */
export async function rebuildD1SearchIndex(
  connection: D1ConnectionDriver,
): Promise<void> {
  try {
    await connection.execute({
      sql: `INSERT INTO chunks_fts(chunks_fts) SELECT 'rebuild' WHERE ${INCOMPLETE}`,
    });
  } catch (error) {
    await connection
      .execute({ sql: "DROP TABLE IF EXISTS chunks_fts" })
      .catch(() => {});
    throw error;
  }
  await connection.execute({
    sql: `DELETE FROM ${SETUP_TABLE} WHERE variant = ?`,
    args: [CLAIM],
  });
}

async function needsRebuild(
  connection: D1ConnectionDriver,
  objects: ReadonlySet<string>,
): Promise<boolean> {
  if (!objects.has("chunks")) return false;
  const whole = ["chunks_fts", "chunks_ai", "chunks_ad"].every((name) =>
    objects.has(name),
  );
  const { rows } = await connection.execute({
    sql: whole
      ? `SELECT 1 WHERE ${INCOMPLETE}`
      : "SELECT 1 FROM chunks LIMIT 1",
  });
  return rows.length > 0;
}
