import type * as rdfjs from "@rdfjs/types";

/**
 * HistoryStart marks when a world's history began. Past states from this time
 * on can be read; earlier ones cannot, because the text of facts removed
 * before it was not kept.
 */
export interface HistoryStart {
  /** startedAt is the ISO 8601 time history was turned on. */
  startedAt: string;
}

/** HistoryRequest names one past state. Give exactly one of its fields. */
export interface HistoryRequest {
  /** commitId reads the state right after this commit (see ProvenanceRecord.commitId). */
  commitId?: string;

  /** at reads the state after every commit recorded at or before this ISO 8601 time. */
  at?: string;
}

/** HistoryResponse is one past state of a world. */
export interface HistoryResponse {
  /** quads are the facts the world stored then. */
  quads: rdfjs.Quad[];
}

/** EraseRequest names the facts to erase. */
export interface EraseRequest {
  /** quads are the facts, stored now or kept as removed. Unknown ones are ignored. */
  quads: rdfjs.Quad[];
}

/**
 * HistoryUnavailableError says a past state cannot be read: history is off,
 * the state is from before it started, or the commit is unknown.
 */
export class HistoryUnavailableError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "HistoryUnavailableError";
  }
}

/**
 * HistoryHandler is the capability a quad store offers when it can keep a
 * world's history: the text of removed facts, so past states can be read.
 */
export interface HistoryHandler {
  /**
   * startHistory turns history on from now and returns its start mark. Called
   * again, it keeps the first mark.
   */
  startHistory(): Promise<HistoryStart>;

  /**
   * stopHistory turns history off: it deletes the kept text of removed facts
   * and the start mark, so no past state can be read until history starts
   * again, from then. Provenance records stay. With history off, it does
   * nothing.
   */
  stopHistory(): Promise<void>;

  /** historyStart returns the start mark, or null while history is off. */
  historyStart(): Promise<HistoryStart | null>;

  /**
   * stateAt reads one past state. It rejects with HistoryUnavailableError when
   * that state cannot be read, and with RangeError for a malformed request.
   */
  stateAt(request: HistoryRequest): Promise<HistoryResponse>;

  /**
   * erase takes facts out for good: out of the store if stored, with every
   * provenance record of them, every link to them, and their kept text. It
   * records nothing, so past states read afterwards never held them, and a
   * commit whose records were all erased can no longer be named. It works
   * with history off too. SHACL shapes never refuse it: a fact a shape needs
   * still goes, because erasing is an obligation, not an edit.
   */
  erase(request: EraseRequest): Promise<void>;
}

/**
 * checkHistoryRequest throws RangeError unless the request names exactly one
 * of commitId and a parseable time. Every backend calls it, so all reject the
 * same requests.
 */
export function checkHistoryRequest(request: HistoryRequest): void {
  const given = [request.commitId, request.at].filter((v) => v !== undefined);
  if (given.length !== 1) {
    throw new RangeError("Give exactly one of commitId and at.");
  }
  if (request.commitId !== undefined && request.commitId.length === 0) {
    throw new RangeError("commitId must not be empty.");
  }
  if (request.at !== undefined && Number.isNaN(Date.parse(request.at))) {
    throw new RangeError(`at is not a time: ${request.at}`);
  }
}
