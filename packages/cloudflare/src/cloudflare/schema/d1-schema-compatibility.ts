import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

export interface D1SchemaCompatibilityIssue {
  table: string;
  detail: string;
}

export interface D1SchemaCompatibilityReport {
  compatible: boolean;
  issues: D1SchemaCompatibilityIssue[];
  schemaVersion: number | null;
}

export interface D1SchemaCompatibilityOptions {
  worldId?: string;

  /**
   * requireDerivedColumn also requires `quads.derived`. Databases created
   * before inference existed lack it; add it with
   * `migrations/0001-quads-derived-column.sql`. Worlds that do not opt in to
   * inference never need it, so the schema version is unchanged.
   */
  requireDerivedColumn?: boolean;
}

export const D1_DATA_PLANE_SCHEMA_VERSION = 4;
const SCHEMA_VERSION_TABLE = "worlds_data_plane_schema";

const REQUIRED_COLUMNS: Record<string, string[]> = {
  quads: [
    "quad_id",
    "s",
    "s_type",
    "p",
    "o",
    "o_type",
    "o_datatype",
    "o_lang",
    "g",
    "g_type",
  ],
  chunks: [
    "chunk_id",
    "quad_id",
    "subject",
    "predicate",
    "graph",
    "value",
    "fts_value",
    "vector",
  ],
};

/**
 * REQUIRED_PRIMARY_KEYS lists the accepted primary-key column sets per table.
 * `quads` accepts the legacy quad_id key so a Worker deployed before
 * migrations/0002-quads-world-scoped-key.sql has run still starts; only the
 * composite (world_id, quad_id) key isolates worlds that hold the same triple.
 */
const REQUIRED_PRIMARY_KEYS: Record<string, string[][]> = {
  [SCHEMA_VERSION_TABLE]: [["schema_version_id"]],
  quads: [["quad_id"], ["quad_id", "world_id"]],
  chunks: [["chunk_id"]],
};

/** Inspect the actual D1 schema and report missing required tables or columns. */
export async function checkD1SchemaCompatibility(
  connection: D1ConnectionDriver,
  options: D1SchemaCompatibilityOptions = {},
): Promise<D1SchemaCompatibilityReport> {
  const issues: D1SchemaCompatibilityIssue[] = [];
  let schemaVersion: number | null = null;
  const versionTableResult = await connection.execute<{ name: string }>({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    args: [SCHEMA_VERSION_TABLE],
  });
  if (versionTableResult.rows.length === 0) {
    issues.push({
      table: SCHEMA_VERSION_TABLE,
      detail: "missing schema version table",
    });
  } else {
    const versionTableInfo = await connection.execute<{
      name: string;
      pk: number;
    }>({
      sql: `PRAGMA table_info(${SCHEMA_VERSION_TABLE})`,
    });
    const versionColumns = new Set(
      versionTableInfo.rows.map((column) => column.name),
    );
    for (const column of ["schema_version_id", "version", "applied_at"]) {
      if (!versionColumns.has(column)) {
        issues.push({
          table: SCHEMA_VERSION_TABLE,
          detail: `missing column ${column}`,
        });
      }
    }
    const versionPrimaryKeys = versionTableInfo.rows.filter(
      (column) => Number(column.pk) > 0,
    );
    if (
      versionPrimaryKeys.length !== 1 ||
      versionPrimaryKeys[0]?.name !==
        REQUIRED_PRIMARY_KEYS[SCHEMA_VERSION_TABLE]![0]![0]
    ) {
      const found =
        versionPrimaryKeys.map((column) => column.name).join(", ") || "none";
      issues.push({
        table: SCHEMA_VERSION_TABLE,
        detail: `expected primary key ${
          REQUIRED_PRIMARY_KEYS[SCHEMA_VERSION_TABLE]![0]![0]
        }, found ${found}`,
      });
    }
    if (versionColumns.has("version")) {
      const versionResult = await connection.execute<{ version: number }>({
        sql: `SELECT version FROM ${SCHEMA_VERSION_TABLE} ORDER BY version DESC LIMIT 1`,
      });
      schemaVersion =
        versionResult.rows[0]?.version == null
          ? null
          : Number(versionResult.rows[0].version);
    }
  }
  if (
    schemaVersion !== null &&
    schemaVersion !== D1_DATA_PLANE_SCHEMA_VERSION
  ) {
    issues.push({
      table: SCHEMA_VERSION_TABLE,
      detail: `expected schema version ${D1_DATA_PLANE_SCHEMA_VERSION}, found ${schemaVersion}`,
    });
  }
  const requiredColumns = Object.fromEntries(
    Object.entries(REQUIRED_COLUMNS).map(([table, columns]) => [
      table,
      [
        ...columns,
        ...(options.worldId ? ["world_id"] : []),
        ...(options.requireDerivedColumn && table === "quads"
          ? ["derived"]
          : []),
      ],
    ]),
  );
  for (const [table, columns] of Object.entries(requiredColumns)) {
    const tableResult = await connection.execute<{ name: string }>({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      args: [table],
    });
    if (tableResult.rows.length === 0) {
      issues.push({ table, detail: "missing table" });
      continue;
    }

    const columnResult = await connection.execute<{
      name: string;
      pk: number;
    }>({
      sql: `PRAGMA table_info(${table})`,
    });
    const actual = new Set(columnResult.rows.map((row) => row.name));
    if (actual.has("id")) {
      issues.push({ table, detail: "legacy id column remains" });
    }
    // A world-scoped database opened without a worldId would run unscoped SQL
    // over the shared table: fail closed instead of crossing worlds.
    if (
      options.worldId === undefined &&
      table === "quads" &&
      actual.has("world_id")
    ) {
      issues.push({
        table,
        detail:
          "world-scoped schema present but no worldId was provided; reopen with a worldId",
      });
    }
    for (const column of columns) {
      if (!actual.has(column)) {
        issues.push({ table, detail: `missing column ${column}` });
      }
    }
    const primaryKeys = columnResult.rows.filter(
      (column) => Number(column.pk) > 0,
    );
    const expectedPrimaryKeys = REQUIRED_PRIMARY_KEYS[table] ?? [];
    const actualKey = primaryKeys
      .map((column) => column.name)
      .sort()
      .join(",");
    if (
      !expectedPrimaryKeys.some(
        (key) => [...key].sort().join(",") === actualKey,
      )
    ) {
      const expectedPrimaryKey = expectedPrimaryKeys
        .map((key) => key.join(" + "))
        .join(" or ");
      const found =
        primaryKeys.map((column) => column.name).join(", ") || "none";
      issues.push({
        table,
        detail: `expected primary key ${expectedPrimaryKey}, found ${found}`,
      });
    }
  }
  const ftsTableResult = await connection.execute<{ sql: string }>({
    sql: "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chunks_fts'",
  });
  const ftsSql = ftsTableResult.rows[0]?.sql;
  if (!ftsSql) {
    issues.push({ table: "chunks_fts", detail: "missing table" });
  }
  const ftsColumnResult = await connection.execute<{ name: string }>({
    sql: "PRAGMA table_info(chunks_fts)",
  });
  const ftsColumns = new Set(ftsColumnResult.rows.map((row) => row.name));
  if (!ftsColumns.has("fts_value")) {
    issues.push({ table: "chunks_fts", detail: "missing column fts_value" });
  }
  for (const legacyColumn of ["quad_id"]) {
    if (ftsColumns.has(legacyColumn)) {
      issues.push({
        table: "chunks_fts",
        detail: `legacy ${legacyColumn} column remains`,
      });
    }
  }
  const normalizedFtsSql = (ftsSql ?? "").replaceAll(/\s+/g, "").toLowerCase();
  if (
    !normalizedFtsSql.includes("content='chunks'") ||
    !normalizedFtsSql.includes("content_rowid='chunk_id'") ||
    ftsColumns.size !== 1
  ) {
    issues.push({
      table: "chunks_fts",
      detail: "not canonical external-content FTS5 schema",
    });
  }

  return { compatible: issues.length === 0, issues, schemaVersion };
}

/**
 * Validate the schema and throw an actionable error before serving traffic.
 * With `existingTables`, only those are judged: setup is about to create the
 * others, which a setup that stopped halfway did not reach.
 */
export async function assertD1SchemaCompatible(
  connection: D1ConnectionDriver,
  options: D1SchemaCompatibilityOptions = {},
  existingTables?: ReadonlySet<string>,
): Promise<void> {
  const report = await checkD1SchemaCompatibility(connection, options);
  const found = report.issues.filter(
    (issue) => existingTables?.has(issue.table) ?? true,
  );
  if (found.length > 0) {
    const issues = found
      .map((issue) => `${issue.table}: ${issue.detail}`)
      .join(", ");
    throw new Error(
      `D1 schema is incompatible with @wazootech/worlds-cloudflare: ${issues}. ` +
        `Automatic schema creation is not an in-place migration. Apply the ` +
        `documented clean reset before serving traffic (a missing quads.derived ` +
        `column, needed only for inference, is added by ` +
        `migrations/0001-quads-derived-column.sql).`,
    );
  }
}
