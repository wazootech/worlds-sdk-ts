import type * as rdfjs from "@rdfjs/types";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
  QuadStoreInterface,
} from "@/client/quad-store/mod.ts";
import type { TransactionContext } from "@/client/quad-store/mod.ts";
import {
  collectQuadsFromStream,
  createRdfjsStoreCommitHandler,
  exportFromRdfjsStore,
  hashQuad,
  importViaTransaction,
  InMemoryChangeLogStore,
  InMemoryProvenanceStore,
  recordPatchChangeLog,
  Transaction,
} from "@/client/quad-store/mod.ts";
import { MemoryStore } from "@wazootech/sparql-engine";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import type {
  ChangeLogEntry,
  ChangeLogStore,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";

export { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";
export type { RecordPatchProvenanceOptions } from "./rdfjs-quad-store-provenance.ts";

/**
 * RdfjsQuadStoreOptions configures RdfjsQuadStore dependencies.
 */
export interface RdfjsQuadStoreOptions {
  /** store is the active in-memory quad backend. */
  store?: RdfjsStoreLike;

  /** commit optionally overrides how transactions are persisted. */
  commit?: (
    patch: import("@/client/quad-store/mod.ts").Patch,
    context?: import("@/client/quad-store/mod.ts").TransactionContext,
  ) => Promise<void>;

  /**
   * provenanceStore optionally overrides the sidecar provenance store.
   * Defaults to an InMemoryProvenanceStore scoped to this store instance.
   */
  provenanceStore?: ProvenanceStore;

  /**
   * changeLogEnabled turns on the opt-in change log for this store.
   * Defaults to false; worlds that do not need history pay no storage.
   */
  changeLogEnabled?: boolean;

  /**
   * changeLogStore optionally overrides the append-only change-log store.
   * Defaults to an InMemoryChangeLogStore scoped to this store instance.
   */
  changeLogStore?: ChangeLogStore;
}

/**
 * RdfjsQuadStore is the standard implementation of the QuadStoreInterface that uses
 * an underlying in-memory or compatible RDFJS Store. Every commit records
 * sidecar provenance: write records for insertions, removal tombstones for
 * deletions and replace-mode wipes, and supersedesQuadId links when a commit
 * replaces a quad sharing subject, predicate, and graph. When changeLogEnabled
 * is true, every commit also records append-only change-log entries (add and
 * remove operations with transaction id, time, actor, and source) after the
 * commit handler succeeds, so a failed commit writes no log rows.
 */
export class RdfjsQuadStore implements QuadStoreInterface {
  public readonly provenanceStore: ProvenanceStore;
  public readonly changeLogStore: ChangeLogStore;
  public readonly changeLogEnabled: boolean;

  private readonly store: RdfjsStoreLike;

  public constructor(private readonly options?: RdfjsQuadStoreOptions) {
    this.store = options?.store ?? new MemoryStore();
    this.provenanceStore =
      options?.provenanceStore ?? new InMemoryProvenanceStore();
    this.changeLogStore =
      options?.changeLogStore ?? new InMemoryChangeLogStore();
    this.changeLogEnabled = options?.changeLogEnabled ?? false;
  }

  public async import(request: ImportRequest): Promise<void> {
    const commitHandler =
      this.options?.commit ?? createRdfjsStoreCommitHandler(this.store);
    await importViaTransaction(request, {
      createTransaction: () =>
        new Transaction({
          commit: async (patch, context) => {
            const priorQuads =
              context?.importMode === "replace"
                ? await collectAllQuads(this.store)
                : [];
            await commitHandler(patch, context);
            await this.recordProvenance(patch, context, priorQuads);
            if (this.changeLogEnabled) {
              await this.recordChangeLog(patch, context, priorQuads);
            }
          },
        }),
    });
  }

  public async export(request: ExportRequest): Promise<ExportResponse> {
    return await exportFromRdfjsStore(this.store, request);
  }

  /**
   * provenanceQuery resolves quads matching the RDF pattern and pairs each
   * with its sidecar records and supersedes chain. Quads written before
   * provenance recording return with empty records rather than failing.
   */
  public async provenanceQuery(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    const stream = this.store.match(
      request.subject ?? null,
      request.predicate ?? null,
      request.object ?? null,
    );
    const matches = await collectQuadsFromStream(stream);
    const quads = matches.slice(0, request.limit);
    const results = await Promise.all(
      quads.map(async (quad) => {
        const quadId = hashQuad(quad);
        return {
          quadId,
          quad,
          records: await this.provenanceStore.list({ quadId }),
          history: await this.provenanceStore.history(quadId),
        };
      }),
    );
    return { results };
  }

  private recordProvenance(
    patch: import("@/client/quad-store/mod.ts").Patch,
    context?: TransactionContext,
    priorQuads: rdfjs.Quad[] = [],
  ): Promise<void> {
    return recordPatchProvenance({
      provenanceStore: this.provenanceStore,
      patch,
      context,
      priorQuads,
    });
  }

  /**
   * recordChangeLog appends one change-log entry per added or removed quad
   * in the patch, grouped under one fresh transaction id. It runs only after
   * the commit handler succeeds, so a failed commit writes no log rows.
   */
  private recordChangeLog(
    patch: import("@/client/quad-store/mod.ts").Patch,
    context?: TransactionContext,
    priorQuads: rdfjs.Quad[] = [],
  ): Promise<ChangeLogEntry[]> {
    return recordPatchChangeLog({
      changeLogStore: this.changeLogStore,
      patch,
      context,
      transactionId: crypto.randomUUID(),
      priorQuads,
    });
  }
}

/**
 * collectAllQuads drains every quad currently in the store.
 */
async function collectAllQuads(store: RdfjsStoreLike): Promise<rdfjs.Quad[]> {
  return await collectQuadsFromStream(store.match(null, null, null, null));
}
