import type { HistoryHandler } from "@wazootech/worlds-sdk/quad-store";

/** HISTORY_OFF_MESSAGE is the error a history call gets while provenance is off. */
export const HISTORY_OFF_MESSAGE =
  "History is not configured: turn on provenance.";

/** off rejects with HISTORY_OFF_MESSAGE. */
const off = () => Promise.reject(new Error(HISTORY_OFF_MESSAGE));

/**
 * HISTORY_OFF is the history handler of an SDK whose provenance is off: every
 * call rejects with HISTORY_OFF_MESSAGE, as on Postgres.
 */
export const HISTORY_OFF: HistoryHandler = {
  startHistory: off,
  stopHistory: off,
  historyStart: off,
  stateAt: off,
  erase: off,
};
