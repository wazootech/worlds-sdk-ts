import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { ensureColumn } from "@/cloudflare/schema/d1-add-column.ts";
import {
  assertD1SchemaCompatible,
  D1_DATA_PLANE_SCHEMA_VERSION,
} from "@/cloudflare/schema/d1-schema-compatibility.ts";
import {
  DATA_PLANE_SCHEMA_TABLE_SQL,
  d1AddedColumns,
  d1FactsStatements,
} from "@/cloudflare/schema/d1-schema-statements.ts";
import { createD1WorldIndexes } from "@/cloudflare/schema/d1-world-indexes.ts";
import {
  assertNoD1TableLost,
  listD1SchemaObjects,
} from "@/cloudflare/schema/d1-schema-loss.ts";
import {
  isD1SearchIndexWhole,
  repairD1SearchIndex,
} from "@/cloudflare/schema/d1-search-index-repair.ts";
import {
  readD1SchemaState,
  recordD1SchemaSetup,
  SETUP_TABLE_SQL,
} from "@/cloudflare/schema/d1-schema-setup.ts";

/** D1SchemaLifecycleOptions scopes the schema verification. */
export interface D1SchemaLifecycleOptions {
  worldId?: string;
  requireDerivedColumn: boolean;
}

/**
 * applyD1Schema creates the quads/chunks tables, covering indexes, and the
 * FTS5 external-content table + triggers (idempotent), then stamps and
 * verifies the data-plane schema version. A database where that already
 * finished costs one read.
 *
 * It resolves to false when the facts are ready but the search index is not,
 * because its repair failed or another isolate is at it. Only search and
 * writes need the index, so that is no reason to refuse the database.
 *
 * Statements run through the prepared-statement path (not exec()) because
 * D1's script executor splits on newlines, which would truncate the
 * shared sql-core emitters' multi-line DDL.
 */
export async function applyD1Schema(
  connection: D1ConnectionDriver,
  schemaBuilder: D1SchemaBuilder,
  options: D1SchemaLifecycleOptions,
): Promise<boolean> {
  const setup = {
    schemaBuilder,
    requireDerivedColumn: options.requireDerivedColumn,
  };
  const { ready, missingIndexes } = await readD1SchemaState(connection, setup);
  if (ready !== "incomplete") {
    connection.worldIndexed = await createD1WorldIndexes(
      connection,
      missingIndexes,
    );
  }
  if (ready === "facts and search") return true;
  if (ready === "facts") {
    // Also false when D1 takes no writes, as over a daily limit.
    return repairD1SearchIndex(connection, schemaBuilder).catch(() => false);
  }
  const required = {
    worldId: options.worldId,
    requireDerivedColumn: options.requireDerivedColumn,
  };
  const existing = await listD1SchemaObjects(connection);
  await assertNoD1TableLost(connection, existing);
  if (existing.size > 0) {
    await assertD1SchemaCompatible(connection, required, existing);
  }

  for (const sql of d1FactsStatements(schemaBuilder)) {
    await connection.execute({ sql });
  }
  // CREATE TABLE IF NOT EXISTS leaves an older table as it was, so add the
  // nullable columns it lacks.
  for (const { table, column } of d1AddedColumns(schemaBuilder)) {
    await ensureColumn(connection, table, column);
  }
  connection.worldIndexed = await createD1WorldIndexes(
    connection,
    missingIndexes,
  );
  await connection.execute({ sql: SETUP_TABLE_SQL });
  await connection.execute({ sql: DATA_PLANE_SCHEMA_TABLE_SQL });
  const searchReady =
    (await isD1SearchIndexWhole(connection)) ||
    (await repairD1SearchIndex(connection, schemaBuilder));
  const judged = searchReady
    ? undefined
    : new Set(["quads", "chunks", "worlds_data_plane_schema"]);
  // Verify before stamping. The version row is the record that this database
  // holds the canonical schema, so it must only be written once the columns
  // have actually been confirmed. Stamping first would let a database that
  // failed verification pass every later boot on the version check alone.
  await assertD1SchemaCompatible(connection, required, judged);
  await connection.execute({
    sql: "INSERT OR IGNORE INTO worlds_data_plane_schema (version) VALUES (?)",
    args: [D1_DATA_PLANE_SCHEMA_VERSION],
  });
  await assertD1SchemaCompatible(connection, required, judged);
  // Last, so that a setup that stopped on the way is done again.
  await recordD1SchemaSetup(connection, setup);
  return searchReady;
}

/** countD1Quads returns the row count of the quads table, scoped to worldId. */
export async function countD1Quads(
  connection: D1ConnectionDriver,
  worldId?: string,
): Promise<number> {
  const result = await connection.execute<{ count: number }>({
    sql: worldId
      ? "SELECT COUNT(*) AS count FROM quads WHERE world_id = ?"
      : "SELECT COUNT(*) AS count FROM quads",
    args: worldId ? [worldId] : [],
  });
  return Number(result.rows[0]?.count ?? 0);
}
