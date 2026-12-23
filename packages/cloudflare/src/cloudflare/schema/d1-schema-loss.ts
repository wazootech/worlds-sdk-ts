import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

/** Tables whose rows show that quads were written, or could have been. */
const QUADS_WITNESSES = [
  "chunks",
  "world_versions",
  "provenance",
  // Its row is written only after quads was found in place.
  "worlds_data_plane_schema",
];

/** listD1SchemaObjects lists which of the data plane's tables and search triggers exist. */
export async function listD1SchemaObjects(
  connection: D1ConnectionDriver,
): Promise<Set<string>> {
  const { rows } = await connection.execute<{ name: string }>({
    sql: "SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger') AND name IN ('quads', 'chunks', 'chunks_fts', 'world_versions', 'provenance', 'worlds_data_plane_schema', 'chunks_ai', 'chunks_ad')",
  });
  return new Set(rows.map((row) => row.name));
}

/**
 * assertNoD1TableLost refuses a database that held facts and lost the table
 * they were in. Creating that table again would open the world as if it had
 * always been empty. A setup that stopped halfway passes: it wrote no rows.
 */
export async function assertNoD1TableLost(
  connection: D1ConnectionDriver,
  tables: ReadonlySet<string>,
): Promise<void> {
  const missing = ["quads", "chunks"].find((table) => !tables.has(table));
  if (!missing) return;
  const witnesses = missing === "quads" ? QUADS_WITNESSES : ["quads"];
  for (const witness of witnesses.filter((table) => tables.has(table))) {
    const { rows } = await connection.execute({
      sql: `SELECT 1 FROM ${witness} LIMIT 1`,
    });
    if (rows.length === 0) continue;
    // Another isolate may have finished its setup, and written, since the list was read.
    if ((await listD1SchemaObjects(connection)).has(missing)) return;
    throw new Error(
      `The D1 database lost its ${missing} table: ${witness} still has rows. ` +
        `Creating ${missing} again would hide the loss. Restore the database ` +
        `with D1 Time Travel, or drop all Worlds tables to start empty.`,
    );
  }
}
