import type { ProvenanceRecord } from "@wazootech/worlds-sdk/quad-store";
import { type HistoryMark, lowerMark } from "@wazootech/worlds-sdk/rdfjs";
import {
  HISTORY_MARK_KEY,
  HISTORY_REMOVED_STORE,
  HISTORY_START_STORE,
} from "@/indexeddb/schema.ts";

/** EraseWrite is what erasing facts takes out beside their quads and chunks. */
export interface EraseWrite {
  /** recordStoreName is the object store holding the provenance records. */
  recordStoreName: string;

  /** quadIds are the IDs of the erased facts. */
  quadIds: readonly string[];
}

/**
 * eraseRows queues `write` on `tx`, which must cover the record store and
 * HISTORY_STORES: it deletes the facts' records, the links to them and their
 * kept text, and lowers the start mark by the records deleted from before it.
 * Everything is read in `tx` itself, so no other tab's write lands between.
 */
export function eraseRows(tx: IDBTransaction, write: EraseWrite): void {
  const gone = new Set(write.quadIds);
  if (gone.size === 0) return;
  const kept = tx.objectStore(HISTORY_REMOVED_STORE);
  for (const quadId of gone) kept.delete(quadId);
  const marks = tx.objectStore(HISTORY_START_STORE);
  const request = marks.get(HISTORY_MARK_KEY);
  request.onsuccess = () => {
    const mark = request.result as HistoryMark | undefined;
    const before = mark?.fromRecord ?? 0;
    const records = tx.objectStore(write.recordStoreName);
    eraseRecords(records, gone, before, (count) => {
      if (mark) marks.put(lowerMark(mark, count), HISTORY_MARK_KEY);
    });
  };
}

/**
 * eraseRecords queues deleting the records of the facts in `gone` and the
 * links other records have to them. Once done, it calls `onDone` with how many
 * of the first `before` records it deleted.
 */
export function eraseRecords(
  records: IDBObjectStore,
  gone: ReadonlySet<string>,
  before = 0,
  onDone?: (erasedBefore: number) => void,
): void {
  let position = 0;
  let erasedBefore = 0;
  const request = records.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return onDone?.(erasedBefore);
    const { supersedesQuadId, ...rest } = cursor.value as ProvenanceRecord;
    if (gone.has(rest.quadId)) {
      cursor.delete();
      if (position < before) erasedBefore++;
    } else if (supersedesQuadId !== undefined && gone.has(supersedesQuadId)) {
      cursor.update(rest);
    }
    position++;
    cursor.continue();
  };
}
