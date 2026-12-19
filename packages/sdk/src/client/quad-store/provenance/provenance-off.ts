import type { HistoryHandler } from "./history.ts";

/**
 * ProvenanceOptions turns on provenance for one SDK. Off by default in every
 * store: without it no record is written, `provenance()` rejects with
 * PROVENANCE_OFF_MESSAGE, and every history call with HISTORY_OFF_MESSAGE.
 */
export interface ProvenanceOptions {
  /** enabled opts in. `{ enabled: false }` is the same as omitting it. */
  enabled: boolean;
}

/** PROVENANCE_OFF_MESSAGE is the error `provenance()` gets while provenance is off. */
export const PROVENANCE_OFF_MESSAGE = "Provenance is not configured.";

/** HISTORY_OFF_MESSAGE is the error a history call gets while provenance is off. */
export const HISTORY_OFF_MESSAGE =
  "History is not configured: turn on provenance.";

/** historyOff rejects with HISTORY_OFF_MESSAGE. */
const historyOff = () => Promise.reject(new Error(HISTORY_OFF_MESSAGE));

/**
 * HISTORY_OFF is the history handler of an SDK whose provenance is off: every
 * call rejects with HISTORY_OFF_MESSAGE.
 */
export const HISTORY_OFF: HistoryHandler = {
  startHistory: historyOff,
  stopHistory: historyOff,
  historyStart: historyOff,
  stateAt: historyOff,
  erase: historyOff,
};
