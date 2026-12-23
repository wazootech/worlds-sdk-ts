import type { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";

/** D1AddedColumn is a nullable column that setup adds to a table created without it. */
export interface D1AddedColumn {
  table: string;
  column: string;
}

/** DATA_PLANE_SCHEMA_TABLE_SQL creates the table that holds the canonical schema version. */
export const DATA_PLANE_SCHEMA_TABLE_SQL = `CREATE TABLE IF NOT EXISTS worlds_data_plane_schema (schema_version_id INTEGER PRIMARY KEY, version INTEGER NOT NULL UNIQUE, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`;

/** d1SchemaStatements lists the idempotent DDL that setup runs, in order. */
export function d1SchemaStatements(schemaBuilder: D1SchemaBuilder): string[] {
  return [
    ...schemaBuilder.buildTables(),
    ...schemaBuilder.buildIndexes(),
    schemaBuilder.buildD1ChunksQuadIdIndex(),
    schemaBuilder.buildD1ChunksFtsTable(),
    ...schemaBuilder.buildD1ChunksTriggers(),
  ];
}

/**
 * d1AddedColumns lists the columns that CREATE TABLE IF NOT EXISTS leaves out
 * of an older table: `quads.o_direction` (worlds-cloudflare#138) and
 * `provenance.commit_id` (#159).
 */
export function d1AddedColumns(
  schemaBuilder: D1SchemaBuilder,
): D1AddedColumn[] {
  return [
    { table: "quads", column: "o_direction" },
    ...(schemaBuilder.provenance
      ? [{ table: "provenance", column: "commit_id" }]
      : []),
  ];
}
