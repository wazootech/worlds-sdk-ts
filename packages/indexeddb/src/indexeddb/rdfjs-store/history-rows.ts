import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  hashQuad,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";
import {
  HISTORY_MARK_KEY,
  HISTORY_REMOVED_STORE,
  HISTORY_START_STORE,
} from "@/indexeddb/schema.ts";

/** HISTORY_STORES are the object stores a HistoryWrite touches. */
export const HISTORY_STORES = [HISTORY_START_STORE, HISTORY_REMOVED_STORE];

/** HistoryWrite is the history side of one write. */
export interface HistoryWrite {
  /** removed is the text of facts the write removed, kept only if history is on. */
  removed?: readonly rdfjs.Quad[];

  /** end turns history off: the write was not recorded, so no past state is complete. */
  end?: boolean;
}

/** RemovedRow is the kept text of one removed fact in HISTORY_REMOVED_STORE. */
export interface RemovedRow {
  /** quadId is the fact's quad ID (hashQuad), the row's key. */
  quadId: string;

  /** payload is the SDK's lossless quad record (`toQuadRecord`), as JSON text. */
  payload: string;
}

/** fromRemovedRow reads a removed fact back from its row. */
export function fromRemovedRow(row: RemovedRow): rdfjs.Quad {
  return fromQuadRecord(JSON.parse(row.payload) as QuadRecord);
}

/**
 * writeHistory queues `write` on `tx`, which must cover HISTORY_STORES. It
 * reads the start mark in `tx` itself, so a write racing another SDK's
 * startHistory on the same database still keeps its removed text.
 */
export function writeHistory(tx: IDBTransaction, write: HistoryWrite): void {
  const marks = tx.objectStore(HISTORY_START_STORE);
  const kept = tx.objectStore(HISTORY_REMOVED_STORE);
  if (write.end) {
    marks.delete(HISTORY_MARK_KEY);
    kept.clear();
    return;
  }
  const removed = write.removed ?? [];
  if (removed.length === 0) return;
  const request = marks.get(HISTORY_MARK_KEY);
  request.onsuccess = () => {
    if (!request.result) return;
    for (const quad of removed) {
      kept.put({
        quadId: hashQuad(quad),
        payload: JSON.stringify(toQuadRecord(quad)),
      } satisfies RemovedRow);
    }
  };
}
