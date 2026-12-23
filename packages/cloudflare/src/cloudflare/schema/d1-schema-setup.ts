import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { D1_DATA_PLANE_SCHEMA_VERSION } from "./d1-schema-compatibility.ts";
import { d1AddedColumns, d1SchemaStatements } from "./d1-schema-statements.ts";

/**
 * D1_SCHEMA_SETUP_VERSION names what setup creates. Raise it with every change
 * to that, or a database already set up never gets the change
 * (`d1-schema-setup-version.test.ts` checks). Changes must be additive, since
 * older code runs beside newer code during a deploy.
 *
 * Setup only creates what is missing, by name. To change an index or a trigger,
 * give it a new name; a new definition under the old name reaches new databases
 * only. A new column needs an entry in d1AddedColumns too.
 *
 * It is separate from D1_DATA_PLANE_SCHEMA_VERSION, which older code refuses
 * to see raised, and which was stored by databases that lack later columns.
 */
export const D1_SCHEMA_SETUP_VERSION = 1;

/** SETUP_TABLE holds one row per finished setup. */
export const SETUP_TABLE = "worlds_data_plane_setup";

/** SETUP_TABLE_SQL creates it. */
export const SETUP_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${SETUP_TABLE} (variant TEXT NOT NULL, version INTEGER NOT NULL, completed_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (variant, version))`;

/** D1SchemaSetup is what one kind of SDK needs its database to hold. */
export interface D1SchemaSetup {
  schemaBuilder: D1SchemaBuilder;
  requireDerivedColumn: boolean;
}

/** d1SchemaVariant names the options that change what setup creates or checks. */
export function d1SchemaVariant(setup: D1SchemaSetup): string {
  return [
    setup.schemaBuilder.worldId ? "world" : "single",
    ...(setup.schemaBuilder.provenance ? ["provenance"] : []),
    ...(setup.requireDerivedColumn ? ["derived"] : []),
  ].join("+");
}

/**
 * isD1SchemaSetUp reports, in one read, whether a setup of this version and
 * variant finished on the database. It also looks for each table, index,
 * trigger and added column, so a record that outlived what it describes (a
 * table dropped or rebuilt by hand) does not count.
 */
export async function isD1SchemaSetUp(
  connection: D1ConnectionDriver,
  setup: D1SchemaSetup,
): Promise<boolean> {
  const created = createdNames(setup.schemaBuilder);
  const expected = [
    "setup",
    ...created,
    ...d1AddedColumns(setup.schemaBuilder).map(
      ({ table, column }) => `${table}.${column}`,
    ),
    ...(setup.requireDerivedColumn ? ["quads.derived"] : []),
  ];
  let rows: { name: string }[];
  try {
    ({ rows } = await connection.execute<{ name: string }>({
      sql:
        `SELECT 'setup' AS name FROM ${SETUP_TABLE} WHERE variant = ? AND version = ?` +
        " AND (SELECT MAX(version) FROM worlds_data_plane_schema) = ?" +
        " UNION ALL SELECT name FROM sqlite_master WHERE name IN ('" +
        created.join("', '") +
        "')" +
        " UNION ALL SELECT 'quads.' || name FROM pragma_table_info('quads')" +
        " UNION ALL SELECT 'provenance.' || name FROM pragma_table_info('provenance')",
      args: [
        d1SchemaVariant(setup),
        D1_SCHEMA_SETUP_VERSION,
        D1_DATA_PLANE_SCHEMA_VERSION,
      ],
    }));
  } catch (error) {
    // Never set up, or set up by code from before the record existed.
    if (/no such table: worlds_data_plane_/.test(String(error))) return false;
    throw error;
  }
  const found = new Set(rows.map((row) => row.name));
  // An SDK without a worldId must not open a database that worlds share.
  const scoped = Boolean(setup.schemaBuilder.worldId);
  return (
    found.has("quads.world_id") === scoped &&
    expected.every((name) => found.has(name))
  );
}

/**
 * recordD1SchemaSetup records a finished setup. Call it last: after it, no
 * SDK of this version and variant runs setup on the database again.
 */
export async function recordD1SchemaSetup(
  connection: D1ConnectionDriver,
  setup: D1SchemaSetup,
): Promise<void> {
  await connection.execute({ sql: SETUP_TABLE_SQL });
  await connection.execute({
    sql: `INSERT OR IGNORE INTO ${SETUP_TABLE} (variant, version) VALUES (?, ?)`,
    args: [d1SchemaVariant(setup), D1_SCHEMA_SETUP_VERSION],
  });
}

/** createdNames lists the tables, indexes and triggers that setup creates. */
function createdNames(schemaBuilder: D1SchemaBuilder): string[] {
  return d1SchemaStatements(schemaBuilder).map(
    (sql) => /IF NOT EXISTS (\w+)/.exec(sql)![1]!,
  );
}
