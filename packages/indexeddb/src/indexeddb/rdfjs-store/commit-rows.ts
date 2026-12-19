import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  hashQuad,
  type ProvenanceRecord,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";
import { HISTORY_REMOVED_STORE } from "@/indexeddb/schema.ts";
import { type ChunkWrite, writeChunks } from "./chunk-write.ts";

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

  /** removed is the text of the facts the commit removed, kept while history is on. */
  removed?: rdfjs.Quad[];
}

/** RemovedRow is the kept text of one removed fact in HISTORY_REMOVED_STORE. */
export interface RemovedRow {
  /** quadId is the fact's quad ID (hashQuad), the row's key. */
  quadId: string;

  /** payload is the SDK's lossless quad record (`toQuadRecord`), as JSON text. */
  payload: string;
}

/** toRemovedRow builds the stored row for a removed fact. */
export function toRemovedRow(quad: rdfjs.Quad): RemovedRow {
  return {
    quadId: hashQuad(quad),
    payload: JSON.stringify(toQuadRecord(quad)),
  };
}

/** fromRemovedRow reads a removed fact back from its row. */
export function fromRemovedRow(row: RemovedRow): rdfjs.Quad {
  return fromQuadRecord(JSON.parse(row.payload) as QuadRecord);
}

/** commitRowStores names the object stores `rows` writes to. */
export function commitRowStores(rows?: CommitRows): string[] {
  const removed = rows?.removed?.length ? HISTORY_REMOVED_STORE : undefined;
  return [
    rows?.chunks?.chunkStoreName,
    rows?.provenance?.storeName,
    removed,
  ].filter((name): name is string => name !== undefined);
}

/** writeCommitRows queues `rows` on `tx`, which must cover commitRowStores(rows). */
export function writeCommitRows(tx: IDBTransaction, rows?: CommitRows): void {
  if (rows?.chunks) writeChunks(tx, rows.chunks);
  if (rows?.removed?.length) {
    const kept = tx.objectStore(HISTORY_REMOVED_STORE);
    for (const quad of rows.removed) kept.put(toRemovedRow(quad));
  }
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
