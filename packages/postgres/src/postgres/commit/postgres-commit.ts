import type {
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import {
  commitSqlPatch,
  type SqlCommitDriver,
  type SqlCommitOptions,
  type SqlDialect,
} from "@wazootech/worlds-sqlite/sql-core";
import {
  createProvenanceCommit,
  type PostgresCommitSummary,
} from "@/postgres/provenance/provenance-commit.ts";
import { provenanceTables } from "@/postgres/provenance/provenance-tables.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import {
  createPostgresCommitDriver,
  type PostgresStatement,
} from "./postgres-commit-driver.ts";
import { createPostgresDialect } from "./postgres-dialect.ts";
import {
  DEFAULT_CHUNKS_TABLE,
  type PostgresSearchProjectionOptions,
  toProjectionOptions,
} from "./search-projection.ts";

/** PostgresCommitSearchOptions turns on commit-time chunk projection. */
export interface PostgresCommitSearchOptions extends PostgresSearchProjectionOptions {
  /**
   * searchIndexOnImport controls when chunk rows are written. "incremental"
   * (the default) projects in every commit; "deferred" skips projection during
   * an import and rebuilds once after it; "disabled" never projects at commit.
   */
  searchIndexOnImport?: SearchIndexOnImport;
}

/** PostgresCommitOptions configures createPostgresCommit. */
export interface PostgresCommitOptions {
  /** sql is the SQL surface (postgres.js Sql or the PGlite adapter). */
  sql: PostgresSql;

  /** quadsTableName is the quads table. */
  quadsTableName: string;

  /**
   * search enables chunk projection. Leave it unset for a store with no chunks
   * table: a commit then writes quads only.
   */
  search?: PostgresCommitSearchOptions;

  /**
   * provenance records every commit in the provenance tables, in the commit's
   * transaction (see ensurePostgresProvenanceTables).
   */
  provenance?: boolean;
}

/** PostgresCommitParts are the driver, dialect and options of a store's commit. */
export interface PostgresCommitParts {
  driver: SqlCommitDriver<PostgresStatement>;
  dialect: SqlDialect<PostgresStatement>;
  commitOptions: SqlCommitOptions;
}

/** createPostgresCommitParts builds the parts of a store's commit. */
export function createPostgresCommitParts(
  options: PostgresCommitOptions,
): PostgresCommitParts {
  const { sql, quadsTableName, search } = options;
  return {
    driver: createPostgresCommitDriver({ sql, quadsTableName }),
    dialect: createPostgresDialect({
      quadsTableName,
      chunksTableName: search
        ? (search.searchChunksTableName ?? DEFAULT_CHUNKS_TABLE)
        : undefined,
    }),
    commitOptions: {
      searchIndexOnImport: search?.searchIndexOnImport,
      projection: search ? toProjectionOptions(search) : undefined,
    },
  };
}

/**
 * createPostgresCommit returns Postgres's durable commit: the shared
 * `commitSqlPatch` over a transactional driver and a Postgres dialect. One
 * commit is one SQL transaction (the quads, the deletions, the replace-import
 * wipe, the chunk rows and, with `provenance`, the records together), so it
 * either lands whole or not at all.
 */
export function createPostgresCommit(
  options: PostgresCommitOptions,
): (
  patch: Patch,
  context?: TransactionContext,
) => Promise<PostgresCommitSummary> {
  const parts = createPostgresCommitParts(options);
  if (options.provenance) {
    return createProvenanceCommit({
      ...parts,
      sql: options.sql,
      tables: provenanceTables(options.quadsTableName),
    });
  }
  const { driver, dialect, commitOptions } = parts;
  return (patch, context) =>
    commitSqlPatch(patch, context, driver, dialect, commitOptions);
}
