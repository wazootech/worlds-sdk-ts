import type * as rdfjs from "@rdfjs/types";
import type {
  CommitResult,
  ExportRequest,
  ExportResponse,
  ImportRequest,
  QuadStoreInterface,
} from "@wazootech/worlds-sdk/quad-store";
import {
  exportFromRdfjsStore,
  importViaTransaction,
  Transaction,
} from "@wazootech/worlds-sdk/quad-store";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import {
  commitSqlPatch,
  planSqlProvenance,
  type ProvenanceOptions,
  withProvenance,
} from "@/sql-core/mod.ts";
import { SQLITE_PROVENANCE } from "@/sqlite/provenance/sqlite-provenance.ts";
import type { SqliteStore } from "../rdfjs-store/sqlite-store.ts";
import {
  createSqliteCommit,
  type SqliteCommitCoreOptions,
} from "../commit/create-sqlite-commit.ts";

/** SqliteQuadStoreOptions configures the sqlite quad store. */
export interface SqliteQuadStoreOptions extends SqliteCommitCoreOptions {
  /** store is the underlying SQLite RDF/JS read store (the L1 SqliteStore). */
  store: SqliteStore;

  /**
   * searchIndexOnImport controls when FTS/vector chunk projection runs during
   * import: "incremental" (default), "deferred" (one rebuild pass after the
   * import), or "disabled".
   */
  searchIndexOnImport?: SearchIndexOnImport;

  /**
   * provenance records each commit's changes in its own transaction (see
   * planSqlProvenance). The `provenance` and history tables must exist:
   * initializeSqliteSchema creates them when asked.
   */
  provenance?: ProvenanceOptions;
}

/**
 * SqliteQuadStore implements the QuadStoreInterface for the sqlite L2
 * surface: every commit runs the shared commitSqlPatch, so quads, search
 * chunks and a replace-import wipe land in one atomic transaction (an
 * embedding failure throws before anything is written), and reads go through
 * the shared L1 SqliteStore.
 */
export class SqliteQuadStore implements QuadStoreInterface {
  public constructor(private readonly options: SqliteQuadStoreOptions) {}

  /**
   * import merges or replaces the underlying store with provided RDF source
   * data.
   */
  public async import(request: ImportRequest): Promise<CommitResult> {
    return await importViaTransaction(request, {
      createTransaction: () => this.createTransaction(),
    });
  }

  /**
   * export extracts the graph contents in raw quads or serialized formats.
   */
  public async export(request: ExportRequest): Promise<ExportResponse> {
    return await exportFromRdfjsStore(
      this.options.store as unknown as rdfjs.Store,
      request,
    );
  }

  /**
   * createTransaction returns a Transaction whose commit hook is the shared
   * commitSqlPatch over the sqlite driver and dialect, with the commit's
   * provenance records in its transaction when provenance is on.
   */
  public createTransaction(): Transaction {
    return new Transaction({
      commit: async (patch, context): Promise<CommitResult> => {
        const { driver, dialect, projection, filter } = createSqliteCommit(
          this.options,
        );
        const plan = this.options.provenance?.enabled
          ? await planSqlProvenance(patch, context, driver, {
              ...filter,
              ...SQLITE_PROVENANCE,
              keyOf: dialect.keyOf,
            })
          : undefined;
        const commit = plan
          ? withProvenance(driver, dialect, plan)
          : { driver, dialect };
        await commitSqlPatch(patch, context, commit.driver, commit.dialect, {
          filter,
          projection,
          searchIndexOnImport: this.options.searchIndexOnImport,
        });
        return plan?.commitId === undefined ? {} : { commitId: plan.commitId };
      },
    });
  }
}
