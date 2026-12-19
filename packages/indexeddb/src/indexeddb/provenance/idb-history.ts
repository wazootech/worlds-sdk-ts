import type * as rdfjs from "@rdfjs/types";
import type { ProvenanceRecord } from "@wazootech/worlds-sdk/quad-store";
import {
  type HistoryLog,
  type HistoryMark,
  type HistorySnapshot,
  lowerMark,
} from "@wazootech/worlds-sdk/rdfjs";
import {
  type IndexeddbStore,
  txDone,
} from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import {
  fromQuadRow,
  type QuadRow,
} from "@/indexeddb/rdfjs-store/quad-record.ts";
import {
  fromRemovedRow,
  HISTORY_STORES,
  type RemovedRow,
  writeHistory,
} from "@/indexeddb/rdfjs-store/history-rows.ts";
import {
  HISTORY_MARK_KEY as MARK_KEY,
  HISTORY_REMOVED_STORE,
  HISTORY_START_STORE,
} from "@/indexeddb/schema.ts";
import { provenanceStoreNameOf } from "./idb-provenance-store.ts";

/**
 * IdbHistory is the durable HistoryLog: the start mark and the text of removed
 * facts live in the database's history object stores, so history survives a
 * reload. A commit keeps its removed text in its own transaction (see
 * createProjectingCommit and writeHistory); `keep` is for writes outside one.
 */
export class IdbHistory implements HistoryLog {
  public constructor(private readonly store: IndexeddbStore) {}

  public async mark(): Promise<HistoryMark | null> {
    const tx = await this.transaction("readonly");
    const mark = await settle(
      tx.objectStore(HISTORY_START_STORE).get(MARK_KEY),
    );
    return (mark as HistoryMark | undefined) ?? null;
  }

  /**
   * start takes the time and counts the records in the mark's own transaction,
   * so no commit lands between.
   */
  public async start(mark: HistoryMark): Promise<HistoryMark> {
    const recordStore = provenanceStoreNameOf(this.store);
    const tx = await this.transaction("readwrite", [recordStore]);
    const done = txDone(tx);
    const marks = tx.objectStore(HISTORY_START_STORE);
    let saved = mark;
    const request = marks.get(MARK_KEY);
    const count = tx.objectStore(recordStore).count();
    count.onsuccess = () => {
      const startedAt = new Date().toISOString();
      const fresh = { ...mark, startedAt, fromRecord: count.result };
      saved = request.result ?? fresh;
      marks.put(saved, MARK_KEY);
    };
    await done;
    return saved;
  }

  public async stop(): Promise<void> {
    const tx = await this.transaction("readwrite");
    writeHistory(tx, { end: true });
    await txDone(tx);
  }

  public async keep(quads: readonly rdfjs.Quad[]): Promise<void> {
    const tx = await this.transaction("readwrite");
    writeHistory(tx, { removed: quads });
    await txDone(tx);
  }

  public async forget(
    quadIds: readonly string[],
    recordsBefore: number,
  ): Promise<void> {
    const tx = await this.transaction("readwrite");
    const removed = tx.objectStore(HISTORY_REMOVED_STORE);
    for (const quadId of quadIds) removed.delete(quadId);
    const marks = tx.objectStore(HISTORY_START_STORE);
    const request = marks.get(MARK_KEY);
    request.onsuccess = () => {
      const mark = request.result as HistoryMark | undefined;
      if (mark) marks.put(lowerMark(mark, recordsBefore), MARK_KEY);
    };
    await txDone(tx);
  }

  public async removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>> {
    const tx = await this.transaction("readonly");
    return removedById(await all(tx, HISTORY_REMOVED_STORE));
  }

  /** snapshot reads the quads, records, mark and removed text in one transaction. */
  public async snapshot(): Promise<HistorySnapshot> {
    const quadStore = this.store.storeName;
    const recordStore = provenanceStoreNameOf(this.store);
    const tx = await this.transaction("readonly", [quadStore, recordStore]);
    const [mark, rows, records, removed] = await Promise.all([
      settle<HistoryMark | undefined>(
        tx.objectStore(HISTORY_START_STORE).get(MARK_KEY),
      ),
      all<QuadRow>(tx, quadStore),
      all<ProvenanceRecord>(tx, recordStore),
      all<RemovedRow>(tx, HISTORY_REMOVED_STORE),
    ]);
    return {
      mark: mark ?? null,
      stored: rows.map(fromQuadRow),
      records,
      removedQuads: removedById(removed),
    };
  }

  /** transaction opens the history stores, and `others`, once queued writes have committed. */
  private async transaction(
    mode: IDBTransactionMode,
    others: string[] = [],
  ): Promise<IDBTransaction> {
    await this.store.flush();
    const db = await this.store.openDb();
    return db.transaction([...HISTORY_STORES, ...others], mode);
  }
}

/** removedById keys the kept text of removed facts by quad ID. */
function removedById(rows: RemovedRow[]): Map<string, rdfjs.Quad> {
  return new Map(rows.map((row) => [row.quadId, fromRemovedRow(row)]));
}

/** all reads every row of one object store. */
function all<T>(tx: IDBTransaction, storeName: string): Promise<T[]> {
  return settle<T[]>(tx.objectStore(storeName).getAll());
}

/** settle resolves with a request's result. */
function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
