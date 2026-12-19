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
import {
  checkHistoryRequest,
  createRdfjsStoreCommitHandler,
  exportFromRdfjsStore,
  HISTORY_OFF_MESSAGE,
  importViaTransaction,
  InMemoryProvenanceStore,
  PROVENANCE_OFF_MESSAGE,
  Transaction,
} from "@/client/quad-store/mod.ts";
import type * as rdfjs from "@rdfjs/types";
import { MemoryStore } from "@wazootech/sparql-engine";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import type {
  ProvenanceOptions,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import {
  type RecordedProvenance,
  safeHashQuad,
} from "./rdfjs-quad-store-provenance.ts";
import { queryProvenance } from "./query-provenance.ts";
import { planPatchProvenance } from "./plan-patch-provenance.ts";
import {
  eraseFacts,
  type HistoryLog,
  InMemoryHistory,
  readPastState,
} from "./rdfjs-quad-store-history.ts";

export { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";
export {
  planPatchProvenance,
  planStoredProvenance,
} from "./plan-patch-provenance.ts";
export type { PlannedProvenance } from "./plan-patch-provenance.ts";
export { InMemoryHistory, lowerMark } from "./rdfjs-quad-store-history.ts";
export type {
  HistoryLog,
  HistoryMark,
  HistorySnapshot,
} from "./rdfjs-quad-store-history.ts";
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
  commit?: (patch: Patch, context?: TransactionContext) => Promise<void>;

  /**
   * recordingCommit optionally persists a patch together with its provenance
   * records, for a durable store that writes both in one transaction (see
   * planPatchProvenance). While history is on, it also keeps the text of the
   * facts it removed, as HistoryLog.keep does, in the same write. It returns
   * what it recorded, and the store then records and keeps nothing itself.
   * `commit` still runs every write while provenance is off, and erase's
   * writes unless `erase` is given.
   */
  recordingCommit?: (
    patch: Patch,
    context?: TransactionContext,
  ) => Promise<RecordedProvenance>;

  /**
   * erase optionally takes facts out for good, for a durable store that does
   * it in one transaction: the facts, their provenance records, the links to
   * them and their kept text, with the history start mark lowered by the
   * records deleted from before it. It records nothing. `quadIds` are the IDs
   * of `quads`, less any that has none and so no records.
   */
  erase?: (
    quads: readonly rdfjs.Quad[],
    quadIds: readonly string[],
  ) => Promise<void>;

  /**
   * provenance turns provenance on. Off by default: no record is written,
   * provenanceQuery rejects, and so does every history call.
   */
  provenance?: ProvenanceOptions;

  /**
   * provenanceStore optionally overrides the sidecar provenance store.
   * Defaults to an InMemoryProvenanceStore scoped to this store instance.
   */
  provenanceStore?: ProvenanceStore;

  /** historyLog keeps the history; defaults to an InMemoryHistory. */
  historyLog?: HistoryLog;

  /** history turns history on from construction (see startHistory). It needs provenance. */
  history?: boolean;
}

/**
 * RdfjsQuadStore is the standard implementation of the QuadStoreInterface that uses
 * an underlying in-memory or compatible RDFJS Store. With provenance on, every
 * commit records sidecar provenance for what it really changes: write records
 * for quads it adds, removal tombstones for quads it takes out (including
 * replace-mode wipes), and supersedesQuadId links when a commit replaces a
 * quad sharing subject, predicate, and graph. Commits run one at a time, because what one
 * changes depends on the one before it. With history on, it also keeps the
 * text of removed facts, so past states can be read.
 */
export class RdfjsQuadStore implements QuadStoreInterface, HistoryHandler {
  public readonly provenanceStore: ProvenanceStore;

  private readonly store: RdfjsStoreLike;

  private commitQueue: Promise<unknown> = Promise.resolve();

  private readonly history: HistoryLog;

  private readonly recording: boolean;

  public constructor(private readonly options?: RdfjsQuadStoreOptions) {
    this.store = options?.store ?? new MemoryStore();
    this.provenanceStore =
      options?.provenanceStore ?? new InMemoryProvenanceStore();
    this.history = options?.historyLog ?? new InMemoryHistory();
    this.recording = options?.provenance?.enabled === true;
    if (options?.history && !this.recording) {
      throw new Error(HISTORY_OFF_MESSAGE);
    }
    if (options?.history) void this.startHistory();
  }

  /** startHistory turns history on from now; see HistoryHandler. */
  public startHistory(): Promise<HistoryStart> {
    return this.inHistory(async () => {
      const fromRecord = (await this.provenanceStore.list()).length;
      const startedAt = new Date().toISOString();
      const mark = await this.history.start({ startedAt, fromRecord });
      return { startedAt: mark.startedAt };
    });
  }

  /** stopHistory turns history off; see HistoryHandler. */
  public stopHistory(): Promise<void> {
    return this.inHistory(() => this.history.stop());
  }

  /** historyStart returns the start mark, or null while history is off. */
  public historyStart(): Promise<HistoryStart | null> {
    return this.inHistory(async () => {
      const mark = await this.history.mark();
      return mark && { startedAt: mark.startedAt };
    });
  }

  /** stateAt reads one past state; see HistoryHandler. */
  public stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    return this.inHistory(async () => {
      checkHistoryRequest(request);
      const { store, provenanceStore, history } = this;
      const source = { store, provenanceStore, history };
      return { quads: await readPastState(source, request) };
    });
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
    const { quads } = request;
    const quadIds = quads.flatMap((quad) => safeHashQuad(quad) ?? []);
    return this.inHistory(
      () =>
        this.options?.erase?.(quads, quadIds) ??
        eraseFacts({ write, provenanceStore, history }, quads, quadIds),
    );
  }

  public async export(request: ExportRequest): Promise<ExportResponse> {
    return await exportFromRdfjsStore(this.store, request);
  }

  /** provenanceQuery returns the records of matching quads; see queryProvenance. */
  public async provenanceQuery(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    if (!this.recording) throw new Error(PROVENANCE_OFF_MESSAGE);
    return await queryProvenance(this.store, this.provenanceStore, request);
  }

  /** commitPatch writes one patch, records its provenance and returns its ID. */
  private async commitPatch(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<CommitResult> {
    if (!this.recording) return this.write(patch, context).then(() => ({}));
    const recordingCommit = this.options?.recordingCommit;
    const commit = recordingCommit ?? this.writeThenRecord;
    const { commitId, removed } = await commit(patch, context);
    if (!recordingCommit) await this.history.keep(removed);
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

  /** inHistory runs a history task in order, or rejects while provenance is off. */
  private inHistory<T>(task: () => Promise<T>): Promise<T> {
    if (!this.recording) return Promise.reject(new Error(HISTORY_OFF_MESSAGE));
    return this.runInOrder(task);
  }

  /** runInOrder runs `task` after every earlier commit has settled. */
  private runInOrder<T>(task: () => Promise<T>): Promise<T> {
    const run = this.commitQueue.then(task);
    this.commitQueue = run.catch(() => {});
    return run;
  }
}
