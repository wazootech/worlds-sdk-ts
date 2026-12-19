import type * as rdfjs from "@rdfjs/types";
import type { Patch } from "@wazootech/worlds-sdk";
import type { ProvenanceRecord } from "@wazootech/worlds-sdk/quad-store";
import { fromQuadRow, quadKey, type QuadRow } from "./quad-record.ts";

/** settled resolves with a request's result. */
function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * readTouched reads, from `store` in an open transaction, the stored quads a
 * commit can change: every quad for a replace import, else those of the patch.
 */
export async function readTouched(
  store: IDBObjectStore,
  patch: Patch,
  replacing: boolean,
): Promise<rdfjs.Quad[]> {
  if (replacing) {
    const rows = await settled<QuadRow[]>(store.getAll());
    return rows.map(fromQuadRow);
  }
  const touched = new Map(
    [...patch.insertions, ...patch.deletions].map((q) => [quadKey(q), q]),
  );
  const keys = await Promise.all(
    [...touched.keys()].map((key) => settled(store.getKey(key))),
  );
  return keys.flatMap((key) => touched.get(key as string) ?? []);
}

/** readLastRecord reads the newest record of a provenance object store. */
export async function readLastRecord(
  records: IDBObjectStore,
): Promise<ProvenanceRecord | undefined> {
  const cursor = await settled(records.openCursor(null, "prev"));
  return cursor?.value as ProvenanceRecord | undefined;
}
