import type * as rdfjs from "@rdfjs/types";
import type { HistoryLog, HistoryMark } from "@wazootech/worlds-sdk/rdfjs";
import {
  type IndexeddbStore,
  txDone,
} from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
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

  public async start(mark: HistoryMark): Promise<HistoryMark> {
    const tx = await this.transaction("readwrite");
    const done = txDone(tx);
    const marks = tx.objectStore(HISTORY_START_STORE);
    let saved = mark;
    const request = marks.get(MARK_KEY);
    request.onsuccess = () => {
      if (request.result) saved = request.result as HistoryMark;
      else marks.put(mark, MARK_KEY);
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

  public async forget(quadIds: readonly string[]): Promise<void> {
    const tx = await this.transaction("readwrite");
    const removed = tx.objectStore(HISTORY_REMOVED_STORE);
    for (const quadId of quadIds) removed.delete(quadId);
    await txDone(tx);
  }

  public async removedQuads(): Promise<ReadonlyMap<string, rdfjs.Quad>> {
    const tx = await this.transaction("readonly");
    const rows = await settle(tx.objectStore(HISTORY_REMOVED_STORE).getAll());
    return new Map(
      (rows as RemovedRow[]).map((row) => [row.quadId, fromRemovedRow(row)]),
    );
  }

  /** transaction opens both history stores once queued writes have committed. */
  private async transaction(mode: IDBTransactionMode): Promise<IDBTransaction> {
    await this.store.flush();
    const db = await this.store.openDb();
    return db.transaction(HISTORY_STORES, mode);
  }
}

/** settle resolves with a request's result. */
function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
