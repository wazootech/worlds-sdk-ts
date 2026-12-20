import type * as rdfjs from "@rdfjs/types";
import type {
  HistoryRequest,
  HistoryStart,
  Patch,
  ProvenanceRecord,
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

/** HistorySnapshot is everything a past state is worked out from, at one moment. */
export interface HistorySnapshot {
  /** mark is the start mark, or null while history is off. */
  mark: HistoryMark | null;

  /** stored are the facts the store holds. */
  stored: readonly rdfjs.Quad[];

  /** records are all of the store's provenance records, oldest first. */
  records: readonly ProvenanceRecord[];

  /** removedQuads is the kept text of removed facts, by quad ID. */
  removedQuads: ReadonlyMap<string, rdfjs.Quad>;
}

/**
 * HistoryLog keeps one RdfjsQuadStore's history: its start mark and the text
 * of each fact removed since then. InMemoryHistory is the default; a durable
 * store keeps it on disk, as IndexedDB does. The store serializes calls with
 * its commits.
 */
export interface HistoryLog {
  /** mark returns the start mark, or null while history is off. */
  mark(): Promise<HistoryMark | null>;

  /**
   * start saves `mark` unless history is already on, and returns the saved
   * mark. A log that others can commit to meanwhile takes the time and
   * counts `fromRecord` again as it saves.
   */
  start(mark: HistoryMark): Promise<HistoryMark>;

  /** stop turns history off and drops everything it kept. */
  stop(): Promise<void>;

  /** keep stores the text of facts a commit removed, while history is on. */
  keep(quads: readonly rdfjs.Quad[]): Promise<void>;

  /**
   * forget drops the kept text of these facts, and lowers the mark's
   * fromRecord by `recordsBefore` (default 0), for records erased from before
   * it. A log whose store supplies its own `erase` does not need it.
   */
  forget?(quadIds: readonly string[], recordsBefore?: number): Promise<void>;

  /** removedQuads returns the kept text of removed facts, by quad ID. */
  removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>>;

  /**
   * snapshot reads everything at one moment. A log needs it only when others
   * can commit to the store meanwhile, as another tab can to IndexedDB.
   */
  snapshot?(): Promise<HistorySnapshot>;
}

/** InMemoryHistory is the HistoryLog kept in memory, lost when the process ends. */
export class InMemoryHistory implements HistoryLog {
  private saved: HistoryMark | null = null;
  private readonly removed = new Map<string, rdfjs.Quad>();

  public mark(): Promise<HistoryMark | null> {
    return Promise.resolve(this.saved);
  }

  public start(mark: HistoryMark): Promise<HistoryMark> {
    this.saved ??= mark;
    return Promise.resolve(this.saved);
  }

  public stop(): Promise<void> {
    this.saved = null;
    this.removed.clear();
    return Promise.resolve();
  }

  public keep(quads: readonly rdfjs.Quad[]): Promise<void> {
    if (this.saved) {
      for (const quad of quads) this.removed.set(hashQuad(quad), quad);
    }
    return Promise.resolve();
  }

  public forget(quadIds: readonly string[], recordsBefore = 0): Promise<void> {
    quadIds.forEach((quadId) => this.removed.delete(quadId));
    if (this.saved) this.saved = lowerMark(this.saved, recordsBefore);
    return Promise.resolve();
  }

  public removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>> {
    return Promise.resolve(this.removed);
  }
}

/** lowerMark returns `mark` with `count` fewer records before it. */
export function lowerMark(mark: HistoryMark, count: number): HistoryMark {
  return { ...mark, fromRecord: Math.max(0, mark.fromRecord - count) };
}

/** HistorySource is where readPastState reads from in one RdfjsQuadStore. */
export interface HistorySource {
  store: RdfjsStoreLike;
  provenanceStore: ProvenanceStore;
  history: HistoryLog;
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
  const { mark, stored, records, removedQuads } =
    (await history.snapshot?.()) ?? {
      mark: await history.mark(),
      stored: await collectAllQuads(store),
      records: await provenanceStore.list(),
      removedQuads: await history.removedQuads(),
    };
  if (!mark) throw new HistoryUnavailableError("History is off.");
  return replayHistory({
    stored,
    records: records.slice(mark.fromRecord),
    removedQuads,
    start: { startedAt: mark.startedAt },
    request,
  });
}

/**
 * EraseWriter takes facts out for good in one write. `quadIds` are the IDs of
 * `quads`, less any that has none and so no records.
 */
export type EraseWriter = (
  quads: readonly rdfjs.Quad[],
  quadIds: readonly string[],
) => Promise<void>;

/** EraseTarget is what eraseFacts changes in one RdfjsQuadStore. */
export interface EraseTarget {
  /** write runs the store's write path, without provenance. */
  write: (patch: Patch) => Promise<void>;
  provenanceStore: ProvenanceStore;
  history: HistoryLog;

  /** erase does the whole erase itself, if given. */
  erase?: EraseWriter;
}

/**
 * eraseFacts takes facts out of the store, deletes their provenance records
 * and the links to them, and drops their kept text. It records nothing. The
 * order keeps history readable if erasing stops partway: a mark lowered too
 * soon only replays records it need not, and text is needed until its records go.
 * A store that others commit to meanwhile supplies `erase`, which runs instead.
 */
export async function eraseFacts(
  target: EraseTarget,
  quads: readonly rdfjs.Quad[],
): Promise<void> {
  const quadIds = quads.flatMap((quad) => safeHashQuad(quad) ?? []);
  if (target.erase) return await target.erase(quads, quadIds);
  const { provenanceStore, history } = target;
  if (!provenanceStore.erase || !history.forget) {
    throw new Error("This provenance store cannot erase records.");
  }
  const gone = new Set(quadIds);
  await target.write({ insertions: [], deletions: [...quads] });
  const mark = await history.mark();
  const before = (await provenanceStore.list()).slice(0, mark?.fromRecord ?? 0);
  const erased = before.filter(({ quadId }) => gone.has(quadId));
  await history.forget([], erased.length);
  await provenanceStore.erase(quadIds);
  await history.forget(quadIds);
}
