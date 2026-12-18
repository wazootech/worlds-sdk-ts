import type {
  EraseRequest,
  ExportRequest,
  ExportResponse,
  HistoryHandler,
  HistoryRequest,
  HistoryResponse,
  HistoryStart,
  CommitResult,
  ImportRequest,
  Patch,
  QuadStoreInterface,
  TransactionContext,
} from "@/client/quad-store/mod.ts";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import {
  checkHistoryRequest,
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
  collectAllQuads,
  type RecordedProvenance,
} from "./rdfjs-quad-store-provenance.ts";
import { planPatchProvenance } from "./plan-patch-provenance.ts";
import { eraseFacts, InMemoryHistory } from "./rdfjs-quad-store-history.ts";

export { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";
export { planPatchProvenance } from "./plan-patch-provenance.ts";
export type { PlannedProvenance } from "./plan-patch-provenance.ts";
export type {
  RecordedProvenance,
  RecordPatchProvenanceOptions,
} from "./rdfjs-quad-store-provenance.ts";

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
   * recordingCommit optionally persists a patch together with its provenance
   * records, for a durable store that writes both in one transaction (see
   * planPatchProvenance). It returns what it recorded, and the store then
   * records nothing itself. `commit` still runs erase's writes.
   */
  recordingCommit?: (
    patch: Patch,
    context?: TransactionContext,
  ) => Promise<RecordedProvenance>;

  /**
   * provenanceStore optionally overrides the sidecar provenance store.
   * Defaults to an InMemoryProvenanceStore scoped to this store instance.
   */
  provenanceStore?: ProvenanceStore;

  /** history turns history on from construction (see startHistory). */
  history?: boolean;
}

/**
 * RdfjsQuadStore is the standard implementation of the QuadStoreInterface that uses
 * an underlying in-memory or compatible RDFJS Store. Every commit records
 * sidecar provenance for what it really changes: write records for quads it
 * adds, removal tombstones for quads it takes out (including replace-mode
 * wipes), and supersedesQuadId links when a commit replaces a quad sharing
 * subject, predicate, and graph. Commits run one at a time, because what one
 * changes depends on the one before it. With history on, it also keeps the
 * text of removed facts, so past states can be read.
 */
export class RdfjsQuadStore implements QuadStoreInterface, HistoryHandler {
  public readonly provenanceStore: ProvenanceStore;

  private readonly store: RdfjsStoreLike;

  private commitQueue: Promise<unknown> = Promise.resolve();

  private readonly history = new InMemoryHistory();

  public constructor(private readonly options?: RdfjsQuadStoreOptions) {
    this.store = options?.store ?? new MemoryStore();
    this.provenanceStore =
      options?.provenanceStore ?? new InMemoryProvenanceStore();
    if (options?.history) void this.startHistory();
  }

  /** startHistory turns history on from now; see HistoryHandler. */
  public startHistory(): Promise<HistoryStart> {
    return this.runInOrder(async () =>
      this.history.start((await this.provenanceStore.list()).length),
    );
  }

  /** stopHistory turns history off; see HistoryHandler. */
  public stopHistory(): Promise<void> {
    return this.runInOrder(() => Promise.resolve(this.history.stop()));
  }

  /** historyStart returns the start mark, or null while history is off. */
  public historyStart(): Promise<HistoryStart | null> {
    return this.runInOrder(() => Promise.resolve(this.history.startMark()));
  }

  /** stateAt reads one past state; see HistoryHandler. */
  public async stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    checkHistoryRequest(request);
    return await this.runInOrder(async () => ({
      quads: this.history.stateAt(
        request,
        await collectAllQuads(this.store),
        await this.provenanceStore.list(),
      ),
    }));
  }

  /** import commits the data and returns the commit's ID. */
  public import(request: ImportRequest): Promise<CommitResult> {
    return importViaTransaction(request, {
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

  /** erase takes facts out for good; see HistoryHandler. */
  public erase(request: EraseRequest): Promise<void> {
    const { provenanceStore, history } = this;
    const write = (patch: Patch) => this.write(patch);
    return this.runInOrder(() =>
      eraseFacts({ write, provenanceStore, history }, request.quads),
    );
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

  /** commitPatch writes one patch, records its provenance and returns its ID. */
  private async commitPatch(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<CommitResult> {
    const commit = this.options?.recordingCommit ?? this.writeThenRecord;
    const { commitId, removed } = await commit(patch, context);
    this.history.keep(removed);
    return commitId === undefined ? {} : { commitId };
  }

  /** writeThenRecord writes a patch, then appends its records to the provenance store. */
  private readonly writeThenRecord = async (
    patch: Patch,
    context?: TransactionContext,
  ): Promise<RecordedProvenance> => {
    const plan = await planPatchProvenance(this.store, patch, context);
    await this.write(patch, context);
    for (const record of plan.records)
      await this.provenanceStore.record(record);
    return plan;
  };

  /** write runs the configured write path, or writes straight to the store. */
  private write(patch: Patch, context?: TransactionContext): Promise<void> {
    const write =
      this.options?.commit ?? createRdfjsStoreCommitHandler(this.store);
    return write(patch, context);
  }

  /** runInOrder runs `task` after every earlier commit has settled. */
  private runInOrder<T>(task: () => Promise<T>): Promise<T> {
    const run = this.commitQueue.then(task);
    this.commitQueue = run.catch(() => {});
    return run;
  }
}
