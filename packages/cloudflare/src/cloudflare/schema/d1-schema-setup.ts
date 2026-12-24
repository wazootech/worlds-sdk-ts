import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { D1_DATA_PLANE_SCHEMA_VERSION } from "./d1-schema-compatibility.ts";
import { missingWorldIndexes } from "./d1-world-indexes.ts";
import {
  d1AddedColumns,
  d1FactsStatements,
  d1SchemaStatements,
} from "./d1-schema-statements.ts";
import {
  SEARCH_OBJECTS,
  SEARCH_REPAIR,
  SEARCH_UNFILLED,
} from "./d1-search-index-state.ts";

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
 * The world indexes are not part of it: every open looks for them.
 *
 * It is separate from D1_DATA_PLANE_SCHEMA_VERSION, which older code refuses
 * to see raised, and which was stored by databases that lack later columns.
 */
export const D1_SCHEMA_SETUP_VERSION = 1;

/** SETUP_TABLE holds one row per finished setup. */
export const SETUP_TABLE = "worlds_data_plane_setup";

/** SETUP_TABLE_SQL creates it. */
export const SETUP_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${SETUP_TABLE} (variant TEXT NOT NULL, version INTEGER NOT NULL, completed_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (variant, version))`;

/**
 * SEARCH_BROKEN is true while the index is marked for a repair, or visibly not
 * filled. It reads about five rows.
 */
export const SEARCH_BROKEN = `(EXISTS (SELECT 1 FROM ${SETUP_TABLE} WHERE variant = '${SEARCH_REPAIR}') OR ${SEARCH_UNFILLED})`;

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

/** D1SchemaState tells what of a database can be used. */
export interface D1SchemaState {
  ready: "incomplete" | "facts" | "facts and search";

  /** missingIndexes creates the world indexes that the database lacks. */
  missingIndexes: string[];
}

/**
 * readD1SchemaState reports, in one read, whether a setup of this version and
 * variant finished on the database. It also looks for each table, index,
 * trigger and added column, so a record that outlived what it describes (a
 * table dropped or rebuilt by hand) does not count.
 */
export async function readD1SchemaState(
  connection: D1ConnectionDriver,
  setup: D1SchemaSetup,
): Promise<D1SchemaState> {
  const found = await findSetup(connection, setup);
  // An SDK without a worldId must not open a database that worlds share.
  const scoped = Boolean(setup.schemaBuilder.worldId);
  const facts = [
    "setup",
    ...createdNames(d1FactsStatements(setup.schemaBuilder)),
    ...d1AddedColumns(setup.schemaBuilder).map(
      ({ table, column }) => `${table}.${column}`,
    ),
    ...(setup.requireDerivedColumn ? ["quads.derived"] : []),
  ];
  const missingIndexes = missingWorldIndexes(
    setup.schemaBuilder.buildWorldIndexes(),
    found,
  );
  if (
    found.has("quads.world_id") !== scoped ||
    !facts.every((name) => found.has(name))
  ) {
    return { ready: "incomplete", missingIndexes };
  }
  const searchReady =
    SEARCH_OBJECTS.every((name) => found.has(name)) &&
    !found.has(SEARCH_REPAIR);
  return { ready: searchReady ? "facts and search" : "facts", missingIndexes };
}

async function findSetup(
  connection: D1ConnectionDriver,
  setup: D1SchemaSetup,
  searchBroken = SEARCH_BROKEN,
): Promise<Set<string>> {
  const created = createdNames([
    ...d1SchemaStatements(setup.schemaBuilder),
    ...setup.schemaBuilder.buildWorldIndexes(),
  ]);
  try {
    // D1 allows no more than five parts in a compound SELECT.
    const { rows } = await connection.execute<{ name: string }>({
      sql:
        `SELECT 'setup' AS name FROM ${SETUP_TABLE} WHERE variant = ? AND version = ?` +
        " AND (SELECT MAX(version) FROM worlds_data_plane_schema) = ?" +
        // A world index counts by its columns, not by its name.
        " UNION ALL SELECT CASE WHEN name LIKE 'idx_quads_world%' THEN sql ELSE name END FROM sqlite_master WHERE name IN ('" +
        created.join("', '") +
        "')" +
        " UNION ALL SELECT 'quads.' || name FROM pragma_table_info('quads')" +
        " UNION ALL SELECT 'provenance.' || name FROM pragma_table_info('provenance')" +
        ` UNION ALL SELECT '${SEARCH_REPAIR}' WHERE ${searchBroken}`,
      args: [
        d1SchemaVariant(setup),
        D1_SCHEMA_SETUP_VERSION,
        D1_DATA_PLANE_SCHEMA_VERSION,
      ],
    });
    return new Set(rows.map((row) => row.name));
  } catch (error) {
    // Never set up, or set up by code from before the record existed.
    if (/no such table: worlds_data_plane_/.test(String(error))) {
      return new Set();
    }
    // Without chunks or its index, the names alone tell what is missing.
    if (/no such table: chunks/.test(String(error)) && searchBroken !== "1") {
      return findSetup(connection, setup, "1");
    }
    throw error;
  }
}

/**
 * recordD1SchemaSetup records a finished setup. Call it last: after it, no
 * SDK of this version and variant runs setup on the database again. A search
 * index that still needs a repair has its own mark (SEARCH_REPAIR).
 */
export async function recordD1SchemaSetup(
  connection: D1ConnectionDriver,
  setup: D1SchemaSetup,
): Promise<void> {
  await connection.execute({
    sql: `INSERT OR IGNORE INTO ${SETUP_TABLE} (variant, version) VALUES (?, ?)`,
    args: [d1SchemaVariant(setup), D1_SCHEMA_SETUP_VERSION],
  });
}

/** createdNames lists the tables, indexes and triggers that the statements create. */
function createdNames(statements: string[]): string[] {
  return statements.map((sql) => /IF NOT EXISTS (\w+)/.exec(sql)![1]!);
}
