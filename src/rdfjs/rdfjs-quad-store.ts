import type * as rdfjs from "@rdfjs/types";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
  Patch,
  QuadStoreInterface,
  TransactionContext,
} from "@/client/quad-store/mod.ts";
import {
  collectQuadsFromStream,
  createRdfjsStoreCommitHandler,
  exportFromRdfjsStore,
  hashQuad,
  importViaTransaction,
  InMemoryProvenanceStore,
  Transaction,
} from "@/client/quad-store/mod.ts";
import { MemoryStore } from "@wazootech/sparql-engine";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import {
  recordPatchProvenance,
  safeHashQuad,
} from "./rdfjs-quad-store-provenance.ts";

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
}

/**
 * RdfjsQuadStore is the standard implementation of the QuadStoreInterface that uses
 * an underlying in-memory or compatible RDFJS Store. Every commit records
 * sidecar provenance for what it really changes: write records for quads it
 * adds, removal tombstones for quads it takes out (including replace-mode
 * wipes), and supersedesQuadId links when a commit replaces a quad sharing
 * subject, predicate, and graph. Commits run one at a time, because what one
 * changes depends on the one before it.
 */
export class RdfjsQuadStore implements QuadStoreInterface {
  public readonly provenanceStore: ProvenanceStore;

  private readonly store: RdfjsStoreLike;

  private commitQueue: Promise<void> = Promise.resolve();

  public constructor(private readonly options?: RdfjsQuadStoreOptions) {
    this.store = options?.store ?? new MemoryStore();
    this.provenanceStore =
      options?.provenanceStore ?? new InMemoryProvenanceStore();
  }

  public async import(request: ImportRequest): Promise<void> {
    await importViaTransaction(request, {
      createTransaction: () => this.createTransaction(),
    });
  }

  /**
   * createTransaction returns a transaction whose commit runs this store's
   * commit path, provenance included. A SPARQL engine given it as its
   * transaction factory records updates the way imports are recorded.
   */
  public createTransaction(): Transaction {
    return new Transaction({
      commit: (patch, context) =>
        this.runInOrder(() => this.commitPatch(patch, context)),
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

  /** commitPatch writes one patch and records its provenance. */
  private async commitPatch(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<void> {
    const commitHandler =
      this.options?.commit ?? createRdfjsStoreCommitHandler(this.store);
    const replacing = context?.importMode === "replace";
    const priorQuads = replacing ? await collectAllQuads(this.store) : [];
    const existingQuadIds = await this.storedIds(
      replacing ? priorQuads : [...patch.insertions, ...patch.deletions],
      replacing,
    );
    await commitHandler(patch, context);
    await recordPatchProvenance({
      provenanceStore: this.provenanceStore,
      patch,
      context,
      priorQuads,
      existingQuadIds,
    });
  }

  /** runInOrder runs `task` after every earlier commit has settled. */
  private runInOrder(task: () => Promise<void>): Promise<void> {
    const run = this.commitQueue.then(task);
    this.commitQueue = run.catch(() => {});
    return run;
  }

  /**
   * storedIds returns the IDs of the given quads that the store holds now.
   * `known` says the quads were just read from the store.
   */
  private async storedIds(
    quads: readonly rdfjs.Quad[],
    known: boolean,
  ): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const quad of quads) {
      const quadId = safeHashQuad(quad);
      if (quadId === null || ids.has(quadId)) continue;
      if (known || (await this.holds(quad))) ids.add(quadId);
    }
    return ids;
  }

  /** holds says whether the store has exactly this quad. */
  private async holds(quad: rdfjs.Quad): Promise<boolean> {
    const { subject, predicate, object, graph } = quad;
    const stream = this.store.match(subject, predicate, object, graph);
    return (await collectQuadsFromStream(stream)).length > 0;
  }
}

/**
 * collectAllQuads drains every quad currently in the store.
 */
async function collectAllQuads(store: RdfjsStoreLike): Promise<rdfjs.Quad[]> {
  return await collectQuadsFromStream(store.match(null, null, null, null));
}
