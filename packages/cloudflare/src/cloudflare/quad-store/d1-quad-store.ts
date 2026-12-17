import type * as rdfjs from "@rdfjs/types";
import type {
  CommitResult,
  ExportRequest,
  ExportResponse,
  ImportRequest,
  ProvenanceQueryHandler,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  QuadStoreInterface,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  exportFromRdfjsStore,
  importViaTransaction,
  Transaction,
} from "@wazootech/worlds-sdk/quad-store";
import { commitD1Patch } from "@/cloudflare/commit/commit-d1-patch.ts";
import type { D1ClientBaseOptions } from "@/cloudflare/d1-client-base-options.ts";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { queryD1Provenance } from "@/cloudflare/provenance/query-d1-provenance.ts";
import type { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import type {
  D1SearchIndexProjector,
  D1SearchQueryBuilder,
} from "@/cloudflare/search-index/mod.ts";

/**
 * D1QuadStoreOptions defines the configurations for the D1QuadStore.
 */
export interface D1QuadStoreOptions extends D1ClientBaseOptions {
  /** connection is the D1ConnectionDriver wrapping the D1 binding. */
  connection: D1ConnectionDriver;

  /** store is the underlying D1 RDF/JS ReadSource store. */
  store: D1RdfjsStore;

  /** searchQueryBuilder supplies dimension-aware SQL used for deletions and chunk replication. */
  searchQueryBuilder: D1SearchQueryBuilder;

  /** searchIndexProjector manages text chunk synchronisation. */
  searchIndexProjector?: D1SearchIndexProjector;

  /** maxWriteBatchSize caps how many statements are sent per D1 write batch, and so how large a commit can be and still be atomic. Defaults to 2,000. */
  maxWriteBatchSize?: number;

  /** worldId scopes all quad and search-index operations. */
  worldId?: string;
}

/**
 * D1QuadStore implements the QuadStoreInterface for D1 backed durable persistence.
 * It encapsulates transaction routing, commits, and indexing synchronization.
 */
export class D1QuadStore implements QuadStoreInterface, ProvenanceQueryHandler {
  public constructor(private readonly options: D1QuadStoreOptions) {}

  /**
   * import merges or replaces the underlying store with provided RDF source data.
   *
   * @param request The payload defining the ingestion source and overwrite mode.
   */
  public async import(request: ImportRequest): Promise<CommitResult> {
    return await importViaTransaction(request, {
      createTransaction: () => this.createTransaction(),
    });
  }

  /**
   * export extracts the graph contents in raw quads or serialized formats.
   *
   * @param request The desired format specifications.
   */
  public async export(request: ExportRequest): Promise<ExportResponse> {
    return await exportFromRdfjsStore(
      this.options.store as unknown as rdfjs.Store,
      request,
    );
  }

  /**
   * provenanceQuery returns the records and correction history of the quads
   * matching the pattern. It rejects when the world has not opted in.
   */
  public async provenanceQuery(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    if (!this.options.provenance?.enabled) {
      throw new Error("Provenance is not configured.");
    }
    return await queryD1Provenance(request, this.options);
  }

  /**
   * createTransaction returns a pre-configured Transaction bound to internal commit hooks.
   * Its commit uses `defaults` when it is given no context of its own.
   */
  public createTransaction(defaults?: TransactionContext): Transaction {
    return new Transaction({
      commit: (patch, context) =>
        commitD1Patch(patch, context ?? defaults, this.options),
    });
  }
}
