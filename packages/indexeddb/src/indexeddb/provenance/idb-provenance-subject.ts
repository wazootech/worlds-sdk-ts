import type { HistoryConformanceSubject } from "@wazootech/worlds-sdk/testing";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { IdbChunkStore } from "@/indexeddb/search-index/idb-chunk-store.ts";
import { createProjectingCommit } from "@/indexeddb/search-index/idb-projecting-commit.ts";
import { createIdbQuadStore } from "./create-idb-quad-store.ts";

/** failNextRecordAdd makes the next provenance record write throw once, after the quad writes of its transaction. */
export function failNextRecordAdd(): void {
  const proto = IDBObjectStore.prototype;
  const add = proto.add;
  proto.add = function (this: IDBObjectStore, ...args) {
    if (this.name !== "provenance") return add.apply(this, args);
    proto.add = add;
    throw new Error("injected provenance write failure");
  };
}

/**
 * createSubject opens a database and wires the quad store as
 * createIndexeddbWorldsSdk does. Commits write search chunks only if a
 * `textSplitter` is given.
 */
export async function createSubject(
  dbName = `prov-${crypto.randomUUID()}`,
  textSplitter?: TextSplitterInterface,
) {
  const store = new IndexeddbStore({ dbName });
  const chunkStore = new IdbChunkStore({ dbName });
  await chunkStore.openDb();
  const commit = createProjectingCommit({
    store,
    chunkStore,
    projector: textSplitter && { chunkStore, textSplitter },
    provenance: true,
  });
  const quadStore = createIdbQuadStore(store, commit, { enabled: true });
  const subject: HistoryConformanceSubject = {
    commit: async (patch, context) => {
      await quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context);
    },
    storedQuads: () => store.getQuads(),
    records: () => quadStore.provenanceStore.list(),
    failNextWrite: failNextRecordAdd,
    startHistory: () => quadStore.startHistory(),
    stopHistory: () => quadStore.stopHistory(),
    stateAt: (request) => quadStore.stateAt(request),
    erase: (quads) => quadStore.erase({ quads }),
  };
  return { store, chunkStore, quadStore, subject };
}
