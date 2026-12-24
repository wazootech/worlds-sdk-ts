import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

/**
 * D1_WORLD_INDEXES let a database that worlds share find the quads of one world
 * by their graph, predicate, object or subject, in the order that a match pages
 * them. Setup does not require them: without one, reads take longer.
 */
export const D1_WORLD_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_quads_world_object ON quads(world_id, o, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_subject ON quads(world_id, s, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_predicate ON quads(world_id, p, g, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_graph ON quads(world_id, g, quad_id)",
];

/**
 * MAX_ROWS_TO_INDEX is the largest quads table that opening a database adds the
 * indexes to. D1 answers nothing else while it builds one, and stops after 30
 * seconds, so a larger table needs them built by hand at a quiet time.
 */
export const MAX_ROWS_TO_INDEX = 5000;

/**
 * createD1WorldIndexes builds those of the indexes that are missing if the quads
 * table is small, and otherwise logs the statements to run. It resolves to whether the database
 * has them all now, and never throws, since nothing depends on them.
 */
export async function createD1WorldIndexes(
  connection: D1ConnectionDriver,
  expected: readonly string[],
): Promise<boolean> {
  if (expected.length === 0) return true;
  let missing = expected;
  let reason = `quads has more than ${MAX_ROWS_TO_INDEX} rows`;
  try {
    // The highest rowid takes one read, and is never less than the row count.
    const { rows } = await connection.execute<{
      name: string;
      highest: number | null;
    }>({
      sql: "SELECT name, (SELECT MAX(rowid) FROM quads) AS highest FROM sqlite_master WHERE name = 'quads' OR name LIKE 'idx_quads_world%'",
    });
    const found = new Set(rows.map(({ name }) => name));
    missing = expected.filter(
      (sql) => !found.has(/IF NOT EXISTS (\w+)/.exec(sql)![1]!),
    );
    if (missing.length === 0) return true;
    if (Number(rows[0]?.highest ?? 0) <= MAX_ROWS_TO_INDEX) {
      for (const sql of missing) await connection.execute({ sql });
      return true;
    }
  } catch (error) {
    reason = String(error);
  }
  console.warn(
    `D1 lacks indexes that make reads of a world faster (${reason}). ` +
      `Run these when the database is quiet: ${missing.join("; ")}`,
  );
  return false;
}
