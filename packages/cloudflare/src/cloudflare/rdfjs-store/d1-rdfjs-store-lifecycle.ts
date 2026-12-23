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
  d1SchemaStatements,
} from "@/cloudflare/schema/d1-schema-statements.ts";
import {
  assertNoD1TableLost,
  listD1SchemaObjects,
} from "@/cloudflare/schema/d1-schema-loss.ts";
import {
  claimD1SearchIndexRebuild,
  rebuildD1SearchIndex,
} from "@/cloudflare/schema/d1-search-index-repair.ts";
import {
  isD1SchemaSetUp,
  recordD1SchemaSetup,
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
 * Statements run through the prepared-statement path (not exec()) because
 * D1's script executor splits on newlines, which would truncate the
 * shared sql-core emitters' multi-line DDL.
 */
export async function applyD1Schema(
  connection: D1ConnectionDriver,
  schemaBuilder: D1SchemaBuilder,
  options: D1SchemaLifecycleOptions,
): Promise<void> {
  const setup = {
    schemaBuilder,
    requireDerivedColumn: options.requireDerivedColumn,
  };
  if (await isD1SchemaSetUp(connection, setup)) return;
  const existing = await listD1SchemaObjects(connection);
  await assertNoD1TableLost(connection, existing);
  if (existing.size > 0) {
    await assertD1SchemaCompatible(
      connection,
      {
        worldId: options.worldId,
        requireDerivedColumn: options.requireDerivedColumn,
      },
      existing,
    );
  }

  const rebuild = await claimD1SearchIndexRebuild(connection, existing);
  for (const sql of d1SchemaStatements(schemaBuilder)) {
    await connection.execute({ sql });
  }
  // CREATE TABLE IF NOT EXISTS leaves an older table as it was, so add the
  // nullable columns it lacks.
  for (const { table, column } of d1AddedColumns(schemaBuilder)) {
    await ensureColumn(connection, table, column);
  }
  if (rebuild) await rebuildD1SearchIndex(connection);
  await connection.execute({ sql: DATA_PLANE_SCHEMA_TABLE_SQL });
  // Verify before stamping. The version row is the record that this database
  // holds the canonical schema, so it must only be written once the columns
  // have actually been confirmed. Stamping first would let a database that
  // failed verification pass every later boot on the version check alone.
  await assertD1SchemaCompatible(connection, {
    worldId: options.worldId,
    requireDerivedColumn: options.requireDerivedColumn,
  });
  await connection.execute({
    sql: "INSERT OR IGNORE INTO worlds_data_plane_schema (version) VALUES (?)",
    args: [D1_DATA_PLANE_SCHEMA_VERSION],
  });
  await assertD1SchemaCompatible(connection, {
    worldId: options.worldId,
    requireDerivedColumn: options.requireDerivedColumn,
  });
  // Last, so that a setup that stopped on the way is done again.
  await recordD1SchemaSetup(connection, setup);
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
