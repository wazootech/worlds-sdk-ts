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
import { safeHashQuad } from "./rdfjs-quad-store-provenance.ts";

/** HistoryMark is a history start mark and where its records begin. */
export interface HistoryMark extends HistoryStart {
  /** fromRecord is how many provenance records were made before history started. */
  fromRecord: number;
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

  /** start saves `mark` unless history is already on, and returns the saved mark. */
  start(mark: HistoryMark): Promise<HistoryMark>;

  /** stop turns history off and drops everything it kept. */
  stop(): Promise<void>;

  /** keep stores the text of facts a commit removed, while history is on. */
  keep(quads: readonly rdfjs.Quad[]): Promise<void>;

  /** forget drops the kept text of these facts. */
  forget(quadIds: readonly string[]): Promise<void>;

  /** removedQuads returns the kept text of removed facts, by quad ID. */
  removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>>;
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

  public forget(quadIds: readonly string[]): Promise<void> {
    quadIds.forEach((quadId) => this.removed.delete(quadId));
    return Promise.resolve();
  }

  public removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>> {
    return Promise.resolve(this.removed);
  }
}

/**
 * readPastState replays `records`, all of the store's records, back to the
 * requested state. It rejects with HistoryUnavailableError while history is off.
 */
export async function readPastState(
  log: HistoryLog,
  request: HistoryRequest,
  stored: readonly rdfjs.Quad[],
  records: readonly ProvenanceRecord[],
): Promise<rdfjs.Quad[]> {
  const mark = await log.mark();
  if (!mark) throw new HistoryUnavailableError("History is off.");
  return replayHistory({
    stored,
    records: records.slice(mark.fromRecord),
    removedQuads: await log.removedQuads(),
    start: { startedAt: mark.startedAt },
    request,
  });
}

/** EraseTarget is what eraseFacts changes in one RdfjsQuadStore. */
export interface EraseTarget {
  /** write runs the store's write path, without provenance. */
  write: (patch: Patch) => Promise<void>;
  provenanceStore: ProvenanceStore;
  history: HistoryLog;
}

/**
 * eraseFacts takes facts out of the store, deletes their provenance records
 * and the links to them, and drops their kept text. It records nothing.
 */
export async function eraseFacts(
  target: EraseTarget,
  quads: readonly rdfjs.Quad[],
): Promise<void> {
  const { provenanceStore } = target;
  if (!provenanceStore.erase) {
    throw new Error("This provenance store cannot erase records.");
  }
  const quadIds = quads.flatMap((quad) => safeHashQuad(quad) ?? []);
  await target.write({ insertions: [], deletions: [...quads] });
  await provenanceStore.erase(quadIds);
  await target.history.forget(quadIds);
}
