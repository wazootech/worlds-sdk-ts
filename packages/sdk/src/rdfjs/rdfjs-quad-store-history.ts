import type * as rdfjs from "@rdfjs/types";
import type {
  HistoryRequest,
  HistoryStart,
  Patch,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import {
  hashQuad,
  HistoryUnavailableError,
  replayHistory,
} from "@/client/quad-store/mod.ts";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import {
  collectAllQuads,
  safeHashQuad,
} from "./rdfjs-quad-store-provenance.ts";

/** HistoryMark is a history start mark and where its records begin. */
export interface HistoryMark extends HistoryStart {
  /** fromRecord is how many provenance records were made before history started. */
  fromRecord: number;
}

/**
 * InMemoryHistory keeps one RdfjsQuadStore's history: its start mark and the
 * text of each fact removed since then. It is lost when the process ends. The
 * store serializes calls with its commits.
 */
export class InMemoryHistory {
  private saved: HistoryMark | null = null;
  private readonly removed = new Map<string, rdfjs.Quad>();

  /** mark returns the start mark, or null while history is off. */
  public mark(): Promise<HistoryMark | null> {
    return Promise.resolve(this.saved);
  }

  /** start saves `mark` unless history is already on, and returns the saved mark. */
  public start(mark: HistoryMark): Promise<HistoryMark> {
    this.saved ??= mark;
    return Promise.resolve(this.saved);
  }

  /** stop turns history off and drops everything it kept. */
  public stop(): Promise<void> {
    this.saved = null;
    this.removed.clear();
    return Promise.resolve();
  }

  /** keep stores the text of facts a commit removed, while history is on. */
  public keep(quads: readonly rdfjs.Quad[]): Promise<void> {
    if (this.saved) {
      for (const quad of quads) this.removed.set(hashQuad(quad), quad);
    }
    return Promise.resolve();
  }

  /**
   * forget drops the kept text of these facts, and lowers the mark's
   * fromRecord by `recordsBefore`, for records erased from before it.
   */
  public forget(quadIds: readonly string[], recordsBefore = 0): Promise<void> {
    quadIds.forEach((quadId) => this.removed.delete(quadId));
    if (this.saved) {
      const fromRecord = Math.max(0, this.saved.fromRecord - recordsBefore);
      this.saved = { ...this.saved, fromRecord };
    }
    return Promise.resolve();
  }

  /** removedQuads returns the kept text of removed facts, by quad ID. */
  public removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>> {
    return Promise.resolve(this.removed);
  }
}

/** HistorySource is where readPastState reads from in one RdfjsQuadStore. */
export interface HistorySource {
  store: RdfjsStoreLike;
  provenanceStore: ProvenanceStore;
  history: InMemoryHistory;
}

/**
 * readPastState replays all of the store's records back to the requested
 * state. It rejects with HistoryUnavailableError while history is off.
 */
export async function readPastState(
  source: HistorySource,
  request: HistoryRequest,
): Promise<rdfjs.Quad[]> {
  const { store, provenanceStore, history } = source;
  const mark = await history.mark();
  if (!mark) throw new HistoryUnavailableError("History is off.");
  return replayHistory({
    stored: await collectAllQuads(store),
    records: (await provenanceStore.list()).slice(mark.fromRecord),
    removedQuads: await history.removedQuads(),
    start: { startedAt: mark.startedAt },
    request,
  });
}

/** EraseTarget is what eraseFacts changes in one RdfjsQuadStore. */
export interface EraseTarget {
  /** write runs the store's write path, without provenance. */
  write: (patch: Patch) => Promise<void>;
  provenanceStore: ProvenanceStore;
  history: InMemoryHistory;
}

/**
 * eraseFacts takes facts out of the store, deletes their provenance records
 * and the links to them, and drops their kept text. It records nothing. The
 * order keeps history readable if erasing stops partway: a mark lowered too
 * soon only replays records it need not, and text is needed until its records go.
 */
export async function eraseFacts(
  target: EraseTarget,
  quads: readonly rdfjs.Quad[],
): Promise<void> {
  const { provenanceStore, history } = target;
  if (!provenanceStore.erase) {
    throw new Error("This provenance store cannot erase records.");
  }
  const quadIds = quads.flatMap((quad) => safeHashQuad(quad) ?? []);
  const gone = new Set(quadIds);
  await target.write({ insertions: [], deletions: [...quads] });
  const mark = await history.mark();
  const before = (await provenanceStore.list()).slice(0, mark?.fromRecord ?? 0);
  const erased = before.filter(({ quadId }) => gone.has(quadId));
  await history.forget([], erased.length);
  await provenanceStore.erase(quadIds);
  await history.forget(quadIds);
}
