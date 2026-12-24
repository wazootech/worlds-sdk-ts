import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

/**
 * D1_WORLD_INDEXES let a database that worlds share find the quads of one world
 * by their graph, predicate, object or subject, in the order that a match pages
 * them. Setup does not require them: without one, reads take longer.
 */
export const D1_WORLD_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_quads_world_object ON quads(world_id, o, p, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_subject ON quads(world_id, s, p, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_predicate ON quads(world_id, p, g, quad_id)",
  "CREATE INDEX IF NOT EXISTS idx_quads_world_graph ON quads(world_id, g, quad_id)",
];

/**
 * MAX_ROWS_TO_INDEX is the largest quads table, and MAX_BYTES_TO_INDEX the
 * largest database, that opening it adds the indexes to. D1 answers nothing else
 * while it builds one, and stops after 30 seconds, so a larger one needs them
 * built by hand at a quiet time.
 */
export const MAX_ROWS_TO_INDEX = 5000;
export const MAX_BYTES_TO_INDEX = 100_000_000;

/** plain writes a statement as SQLite stores it, without regard to spaces and case. */
const plain = (sql: string) =>
  sql.replace(/IF NOT EXISTS |[\s"`]/gi, "").toLowerCase();

/** missingWorldIndexes leaves out the statements whose index is stored with the same columns. */
export function missingWorldIndexes(
  expected: readonly string[],
  stored: Iterable<string>,
): string[] {
  const found = new Set([...stored].map(plain));
  return expected.filter((sql) => !found.has(plain(sql)));
}

/**
 * createD1WorldIndexes builds those of the indexes that are missing if the quads
 * table is small, and otherwise logs the statements to run. It resolves to
 * whether the database has them all now, and never throws, since nothing depends
 * on them.
 */
export async function createD1WorldIndexes(
  connection: D1ConnectionDriver,
  expected: readonly string[],
): Promise<boolean> {
  if (expected.length === 0) return true;
  const findMissing = async () => {
    const { rows } = await connection.execute<{ sql: string }>({
      sql: "SELECT sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_quads_world%'",
    });
    return missingWorldIndexes(
      expected,
      rows.map(({ sql }) => sql),
    );
  };
  let missing = [...expected];
  let reason = "the database is too large to add them now";
  try {
    missing = await findMissing();
    if (missing.length > 0 && (await isSmall(connection))) {
      for (const sql of missing) await connection.execute({ sql });
      missing = await findMissing();
      reason =
        "an index of that name is not defined exactly like this, so drop it first";
    }
    if (missing.length === 0) return true;
  } catch (error) {
    reason = String(error);
  }
  console.warn(
    `D1 lacks indexes that make reads of a world faster (${reason}). ` +
      `Run these when the database is quiet: ${missing.join("; ")}`,
  );
  return false;
}

/** isSmall reads one row. */
async function isSmall(connection: D1ConnectionDriver): Promise<boolean> {
  // The highest rowid is never less than the row count.
  const { rows, databaseBytes = 0 } = await connection.execute<{
    highest: number | null;
  }>({ sql: "SELECT MAX(rowid) AS highest FROM quads" });
  return (
    Number(rows[0]?.highest ?? 0) <= MAX_ROWS_TO_INDEX &&
    databaseBytes <= MAX_BYTES_TO_INDEX
  );
}
