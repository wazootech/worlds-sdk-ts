import type * as rdfjs from "@rdfjs/types";
import { hashQuad } from "../hash-quad.ts";
import type { ProvenanceRecord } from "./provenance-store.ts";
import {
  type HistoryRequest,
  type HistoryStart,
  HistoryUnavailableError,
} from "./history.ts";

/** ReplayHistoryInput is everything replayHistory needs to work out one past state. */
export interface ReplayHistoryInput {
  /** stored are the facts the world stores now. */
  stored: readonly rdfjs.Quad[];

  /** records are the provenance records made since history started, oldest first. */
  records: readonly ProvenanceRecord[];

  /** removedQuads holds the text of each removed fact, by quad ID. */
  removedQuads: ReadonlyMap<string, rdfjs.Quad>;

  /** start is the history's start mark. */
  start: HistoryStart;

  /**
   * settled is how many of `records` were read before `stored` was. The rest
   * landed during the read, so they are undone whatever the request names.
   * Leave it out when everything was read at one moment.
   */
  settled?: number;

  /** request names the state to read; checkHistoryRequest has accepted it. */
  request: HistoryRequest;
}

/**
 * replayHistory works out a past state from the stored facts by undoing
 * records from the newest back: a write takes its fact away, and a remove
 * puts the kept text back. It throws HistoryUnavailableError for a state from
 * before the start or for a commit with no records since then.
 */
export function replayHistory(input: ReplayHistoryInput): rdfjs.Quad[] {
  const { records, removedQuads } = input;
  const keep = lastKeptIndex(input);
  const state = new Map<string, rdfjs.Quad>();
  input.stored.forEach((quad, index) => state.set(idOf(quad, index), quad));
  for (let index = records.length - 1; index > keep; index--) {
    const record = records[index]!;
    if ((record.type ?? "write") === "write") {
      state.delete(record.quadId);
      continue;
    }
    const text = removedQuads.get(record.quadId);
    if (!text) {
      throw new HistoryUnavailableError(
        `The text of removed fact ${record.quadId} was not kept.`,
      );
    }
    state.set(record.quadId, text);
  }
  return [...state.values()];
}

/** lastKeptIndex is the index of the newest record the requested state includes. */
function lastKeptIndex(input: ReplayHistoryInput): number {
  const { request, start } = input;
  const records = input.records.slice(0, input.settled);
  if (request.commitId !== undefined) {
    const index = lastIndexWhere(
      records,
      (r) => r.commitId === request.commitId,
    );
    if (index === -1) {
      throw new HistoryUnavailableError(
        `No commit ${request.commitId} since history started.`,
      );
    }
    return index;
  }
  const at = Date.parse(request.at!);
  if (at < Date.parse(start.startedAt)) {
    throw new HistoryUnavailableError(
      `History started at ${start.startedAt}, after ${request.at}.`,
    );
  }
  return lastIndexWhere(records, (r) => Date.parse(r.recordedAt) <= at);
}

/** lastIndexWhere is the index of the last record that `test` accepts, or -1. */
function lastIndexWhere(
  records: readonly ProvenanceRecord[],
  test: (record: ProvenanceRecord) => boolean,
): number {
  for (let index = records.length - 1; index >= 0; index--) {
    if (test(records[index]!)) return index;
  }
  return -1;
}

/** idOf keys a stored fact by its ID; one without an ID has no records to undo. */
function idOf(quad: rdfjs.Quad, index: number): string {
  try {
    return hashQuad(quad);
  } catch {
    return `\u0000${index}`;
  }
}
