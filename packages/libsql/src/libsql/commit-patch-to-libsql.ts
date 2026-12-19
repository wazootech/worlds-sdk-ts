import type {
  CommitResult,
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  commitSqlPatch,
  planSqlProvenance,
  withProvenance,
} from "@wazootech/worlds-sqlite/sql-core";
import {
  LIBSQL_QUADS_TABLE,
  LIBSQL_ROW_COLUMNS,
} from "@/libsql/provenance/libsql-provenance.ts";
import { libsqlRowOf } from "@/libsql/commit-patch-statements.ts";
import type { LibsqlWorldsSdkBaseOptions } from "@/libsql/libsql-sdk-base-options.ts";
import {
  createLibsqlCommitDriver,
  createLibsqlDialect,
  LIBSQL_REBUILD_PAGE_SIZE,
} from "./libsql-sql-commit.ts";
import type { LibsqlConnectionDriver } from "./libsql-connection-driver.ts";
import type { LibsqlSearchQueryBuilder } from "./search-index/libsql-search-query-builder.ts";
import type { LibsqlSearchIndexProjector } from "./search-index/libsql-search-index-projector.ts";

export interface CommitPatchToLibsqlOptions extends LibsqlWorldsSdkBaseOptions {
  /** connection is the LibsqlConnectionDriver wrapping the LibSQL transport. */
  connection: LibsqlConnectionDriver;

  /**
   * maxAtomicStatements is the largest commit written as one atomic batch
   * (default 10,000). Above it the commit is written in non-atomic batches of
   * maxWriteBatchSize with cleanup; see writeCommitStatements in
   * `@wazootech/worlds-sqlite/sql-core` for the contract.
   */
  maxAtomicStatements?: number;

  /** maxWriteBatchSize is the statements per batch once a commit exceeds maxAtomicStatements (default 500). */
  maxWriteBatchSize?: number;

  /** searchQueryBuilder supplies dimension-aware SQL used for deletions, inserts, and chunk replication. */
  searchQueryBuilder: LibsqlSearchQueryBuilder;

  /** searchIndexProjector supplies the chunking and embedding configuration; without it no chunks are written. */
  searchIndexProjector?: LibsqlSearchIndexProjector;
}

/**
 * commitPatchToLibsql commits a patch and its search-index chunk rows by
 * running the shared `commitSqlPatch` core (`@wazootech/worlds-sqlite/sql-core`) with the
 * LibSQL driver and dialect. Chunking and embedding happen before any write, so
 * an embedding failure writes nothing; the write is one atomic LibSQL batch up
 * to maxAtomicStatements, then chunked with cleanup. A deferred import ends
 * with the core's full search-index rebuild. With provenance on, the commit's
 * records and the text history keeps join its batch (see planSqlProvenance).
 */
export async function commitPatchToLibsql(
  patch: Patch,
  options: CommitPatchToLibsqlOptions,
  context?: TransactionContext,
): Promise<CommitResult> {
  const filter = { include: options.include, exclude: options.exclude };
  const driver = createLibsqlCommitDriver(options);
  const dialect = createLibsqlDialect(options);
  const plan = options.provenance?.enabled
    ? await planSqlProvenance(patch, context, driver, {
        ...filter,
        table: LIBSQL_QUADS_TABLE,
        keepColumns: LIBSQL_ROW_COLUMNS,
        keepRow: (quad) => {
          const row = libsqlRowOf(quad);
          return LIBSQL_ROW_COLUMNS.map((column) => row[column] ?? null);
        },
      })
    : undefined;
  const commit = plan
    ? withProvenance(driver, dialect, plan)
    : { driver, dialect };
  await commitSqlPatch(patch, context, commit.driver, commit.dialect, {
    filter,
    searchIndexOnImport: options.searchIndexOnImport,
    projection: options.searchIndexProjector?.projectionOptions,
    rebuildPageSize: LIBSQL_REBUILD_PAGE_SIZE,
  });
  return plan?.commitId === undefined ? {} : { commitId: plan.commitId };
}
