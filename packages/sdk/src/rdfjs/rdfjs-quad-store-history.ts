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

/**
 * InMemoryHistory keeps one RdfjsQuadStore's history: its start mark and the
 * text of each fact removed since then. The store serializes calls with its
 * commits.
 */
export class InMemoryHistory {
  private mark: (HistoryStart & { fromRecord: number }) | null = null;
  private readonly removedQuads = new Map<string, rdfjs.Quad>();

  /**
   * start turns history on, if it is off, from the record at `fromRecord` on,
   * and returns the start mark.
   */
  public start(fromRecord: number): HistoryStart {
    this.mark ??= { startedAt: new Date().toISOString(), fromRecord };
    return { startedAt: this.mark.startedAt };
  }

  /** stop turns history off and drops everything it kept. */
  public stop(): void {
    this.mark = null;
    this.removedQuads.clear();
  }

  /** startMark returns the start mark, or null while history is off. */
  public startMark(): HistoryStart | null {
    return this.mark && { startedAt: this.mark.startedAt };
  }

  /** keep stores the text of facts a commit removed, while history is on. */
  public keep(quads: readonly rdfjs.Quad[]): void {
    if (!this.mark) return;
    for (const quad of quads) this.removedQuads.set(hashQuad(quad), quad);
  }

  /** forget drops the kept text of these facts. */
  public forget(quadIds: readonly string[]): void {
    quadIds.forEach((quadId) => this.removedQuads.delete(quadId));
  }

  /** stateAt replays `records`, all of the store's records, back to the requested state. */
  public stateAt(
    request: HistoryRequest,
    stored: readonly rdfjs.Quad[],
    records: readonly ProvenanceRecord[],
  ): rdfjs.Quad[] {
    if (!this.mark) throw new HistoryUnavailableError("History is off.");
    return replayHistory({
      stored,
      records: records.slice(this.mark.fromRecord),
      removedQuads: this.removedQuads,
      start: { startedAt: this.mark.startedAt },
      request,
    });
  }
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
  target.history.forget(quadIds);
}
