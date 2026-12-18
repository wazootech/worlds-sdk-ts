import type {
  ProvenanceHistory,
  ProvenanceListQuery,
  ProvenanceRecord,
  ProvenanceRecordInput,
  ProvenanceStore,
} from "@wazootech/worlds-sdk/quad-store";
import { InMemoryProvenanceStore } from "@wazootech/worlds-sdk/quad-store";
import {
  type IndexeddbStore,
  txDone,
} from "@/indexeddb/rdfjs-store/indexeddb-store.ts";

/** provenanceStoreNameOf is the object store holding `store`'s provenance records. */
export function provenanceStoreNameOf(store: IndexeddbStore): string {
  return store.options.provenanceStoreName ?? "provenance";
}

/**
 * IdbProvenanceStore is the durable ProvenanceStore over the provenance object
 * store, in the quad store's database. Commits do not go through `record`: they
 * write their records in the same transaction as the quads (see
 * createProjectingCommit). Records are append-only, in the order they were made.
 */
export class IdbProvenanceStore implements ProvenanceStore {
  public constructor(private readonly store: IndexeddbStore) {}

  /** record appends one record on its own, outside any commit. */
  public async record(input: ProvenanceRecordInput): Promise<ProvenanceRecord> {
    const record = {
      ...input,
      recordedAt: input.recordedAt ?? new Date().toISOString(),
    };
    await this.store.applyPatch({ insertions: [], deletions: [] }, undefined, {
      provenance: { storeName: this.storeName, records: [record] },
    });
    return record;
  }

  /** list returns matching records, oldest first. */
  public async list(query?: ProvenanceListQuery): Promise<ProvenanceRecord[]> {
    const objectStore = await this.objectStore("readonly");
    const request =
      query?.quadId === undefined
        ? objectStore.getAll()
        : objectStore.index("quadId").getAll(IDBKeyRange.only(query.quadId));
    const records = await new Promise<ProvenanceRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as ProvenanceRecord[]);
      request.onerror = () => reject(request.error);
    });
    if (query?.type === undefined) return records;
    return records.filter((record) => (record.type ?? "write") === query.type);
  }

  /** history walks what the quad replaced and what replaced it, as the in-memory store does. */
  public async history(quadId: string): Promise<ProvenanceHistory> {
    const loaded = new InMemoryProvenanceStore();
    for (const record of await this.list()) await loaded.record(record);
    return await loaded.history(quadId);
  }

  /** erase deletes the records of `quadIds` and the links other records have to them. */
  public async erase(quadIds: readonly string[]): Promise<void> {
    const gone = new Set(quadIds);
    const objectStore = await this.objectStore("readwrite");
    const done = txDone(objectStore.transaction);
    const request = objectStore.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { supersedesQuadId, ...rest } = cursor.value as ProvenanceRecord;
      if (gone.has(rest.quadId)) cursor.delete();
      else if (supersedesQuadId !== undefined && gone.has(supersedesQuadId)) {
        cursor.update(rest);
      }
      cursor.continue();
    };
    await done;
  }

  /** storeName is the provenance object store's name. */
  private get storeName(): string {
    return provenanceStoreNameOf(this.store);
  }

  /** objectStore opens the provenance object store once queued writes have committed. */
  private async objectStore(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    await this.store.flush();
    const db = await this.store.openDb();
    return db.transaction(this.storeName, mode).objectStore(this.storeName);
  }
}
