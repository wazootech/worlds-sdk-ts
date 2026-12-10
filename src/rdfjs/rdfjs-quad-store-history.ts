import type * as rdfjs from "@rdfjs/types";
import type {
  HistoryRequest,
  HistoryStart,
  ProvenanceRecord,
} from "@/client/quad-store/mod.ts";
import {
  hashQuad,
  HistoryUnavailableError,
  replayHistory,
} from "@/client/quad-store/mod.ts";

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
