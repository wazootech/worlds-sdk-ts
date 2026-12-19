import type { LibsqlConnectionDriver } from "./libsql-connection-driver.ts";
import type { LibsqlSchemaBuilder } from "./schema/libsql-schema-builder.ts";
import {
  buildHistoryTables,
  buildProvenanceTable,
} from "@wazootech/worlds-sqlite/sql-core";
import { migrateLibsqlQuadsDirection } from "./migrate-libsql-quads-direction.ts";
import { LIBSQL_ROW_COLUMNS } from "./provenance/libsql-provenance.ts";

/**
 * initializeLibsqlSchema synchronously checks and creates the full set of persistent tables needed.
 * Hexastore covering indexes enable LibsqlRdfjsStore selective SPARQL without full hydration
 * (see https://github.com/wazootech/worlds-sdk-ts/discussions/45).
 * With `provenance`, it also creates the provenance and history tables; an
 * existing database gains them the next time it opens.
 *
 * The statements run in write batches, so clients opening one database at once
 * take turns, and none writes a chunk while the search triggers are replaced.
 */
export async function initializeLibsqlSchema(
  connection: LibsqlConnectionDriver,
  schemaBuilder: LibsqlSchemaBuilder,
  provenance = false,
): Promise<void> {
  const run = (ddl: string[]) => connection.batch(ddl.map((sql) => ({ sql })));
  await run(schemaBuilder.buildTables());
  await migrateLibsqlQuadsDirection(connection, schemaBuilder);
  await migrateLibsqlChunksFtsValue(connection, schemaBuilder);
  await run([
    ...schemaBuilder.buildIndexes(),
    schemaBuilder.buildLibsqlChunksQuadIdIndex(),
    ...(await buildLibsqlChunksFts(connection, schemaBuilder)),
    schemaBuilder.buildLibsqlChunksIndex(),
    ...(provenance
      ? [...buildProvenanceTable(), ...buildHistoryTables(LIBSQL_ROW_COLUMNS)]
      : []),
  ]);
  await rebuildLibsqlChunksFts(connection, schemaBuilder);
}

/**
 * migrateLibsqlChunksFtsValue adds fts_value to legacy chunk tables and backfills from value when missing.
 */
async function migrateLibsqlChunksFtsValue(
  connection: LibsqlConnectionDriver,
  schemaBuilder: LibsqlSchemaBuilder,
): Promise<void> {
  const tableInfo = await connection.execute({
    sql: "PRAGMA table_info(chunks)",
  });
  const hasFtsValueColumn = tableInfo.rows.some(
    (row) => String(row.name) === "fts_value",
  );

  if (!hasFtsValueColumn) {
    try {
      await connection.execute({
        sql: schemaBuilder.buildMigrateChunksFtsValueColumn(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.toLowerCase().includes("duplicate column")) {
        throw error;
      }
    }
    await connection.execute({
      sql: schemaBuilder.buildBackfillChunksFtsValueFromValue(),
    });
  }
}

/**
 * buildLibsqlChunksFts returns the statements that create the FTS5 table and its
 * triggers anew, so discovery indexes fts_value.
 */
async function buildLibsqlChunksFts(
  connection: LibsqlConnectionDriver,
  schemaBuilder: LibsqlSchemaBuilder,
): Promise<string[]> {
  let outdated = false;
  const ftsTableExists = await connection.execute({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chunks_fts'",
  });
  if (ftsTableExists.rows.length > 0) {
    const ftsColumns = await connection.execute({
      sql: "PRAGMA table_info(chunks_fts)",
    });
    outdated = !ftsColumns.rows.some((row) => String(row.name) === "fts_value");
  }

  return [
    ...schemaBuilder.buildDropChunksFtsTriggers(),
    ...(outdated ? [schemaBuilder.buildDropChunksFtsTable()] : []),
    schemaBuilder.buildLibsqlChunksFtsTable(),
    ...schemaBuilder.buildLibsqlChunksTriggers(),
  ];
}

/** rebuildLibsqlChunksFts fills the FTS5 table from the chunks already stored. */
async function rebuildLibsqlChunksFts(
  connection: LibsqlConnectionDriver,
  schemaBuilder: LibsqlSchemaBuilder,
): Promise<void> {
  const chunkCount = await connection.execute({
    sql: "SELECT COUNT(*) AS total FROM chunks",
  });
  const totalChunks = Number(chunkCount.rows[0]?.total ?? 0);
  if (totalChunks > 0) {
    try {
      await connection.execute({
        sql: schemaBuilder.buildRebuildChunksFtsIndex(),
      });
    } catch {
      // FTS rebuild is best-effort during migration; callers can run rebuildLibsqlSearchIndexFromQuads.
    }
  }
}
