import type * as rdfjs from "@rdfjs/types";
import type { ProvenanceRecord } from "@wazootech/worlds-sdk/quad-store";
import { type ChunkWrite, writeChunks } from "./chunk-write.ts";
import { eraseRows, type EraseWrite } from "./erase-rows.ts";
import {
  HISTORY_STORES,
  type HistoryWrite,
  writeHistory,
} from "./history-rows.ts";

/** ProvenanceWrite is the provenance side of one commit. */
export interface ProvenanceWrite {
  /** storeName is the object store holding the provenance records. */
  storeName: string;

  /** records are appended in order; a quad may have many. */
  records: ProvenanceRecord[];
}

/**
 * CommitRows are the rows one commit writes beside its quads. IndexeddbStore
 * writes them in the same IndexedDB transaction, so they commit or abort with
 * the quads.
 */
export interface CommitRows {
  /** chunks are the search chunk rows to drop and write. */
  chunks?: ChunkWrite;

  /** provenance are the commit's provenance records. */
  provenance?: ProvenanceWrite;

  /** history is the commit's history side: removed text to keep, or the end of history. */
  history?: HistoryWrite;

  /** erase is what erasing the patch's deletions also takes out (see eraseRows). */
  erase?: EraseWrite;

  /**
   * plan returns the rows that depend on `stored`, the stored quads the commit
   * can change (see readTouched), in place of those given above. It runs inside
   * the write transaction, so another tab cannot commit in between, and may
   * await only requests on `tx`, or the transaction closes.
   */
  plan?: (
    stored: rdfjs.Quad[],
    tx: IDBTransaction,
  ) => Promise<Pick<CommitRows, "provenance" | "history">>;
}

/** commitRowStores names the object stores `rows` writes to. */
export function commitRowStores(rows?: CommitRows): string[] {
  return [
    rows?.chunks?.chunkStoreName,
    rows?.provenance?.storeName,
    rows?.erase?.recordStoreName,
    ...(rows?.history || rows?.erase ? HISTORY_STORES : []),
  ].filter((name): name is string => name !== undefined);
}

/** writeCommitRows queues `rows` on `tx`, which must cover commitRowStores(rows). */
export function writeCommitRows(tx: IDBTransaction, rows?: CommitRows): void {
  if (rows?.chunks) writeChunks(tx, rows.chunks);
  if (rows?.history) writeHistory(tx, rows.history);
  if (rows?.erase) eraseRows(tx, rows.erase);
  if (!rows?.provenance) return;
  const store = tx.objectStore(rows.provenance.storeName);
  for (const record of rows.provenance.records) store.add(toStored(record));
}

/** toStored drops the fields a record leaves unset, so none is stored as undefined. */
function toStored(record: ProvenanceRecord): ProvenanceRecord {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  ) as unknown as ProvenanceRecord;
}
