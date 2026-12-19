import type * as rdfjs from "@rdfjs/types";
import type { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { provenanceStoreNameOf } from "./idb-provenance-store.ts";

/**
 * createIdbErase returns the erase of the IndexedDB quad store. One readwrite
 * transaction takes out the facts, their search chunks, their records, the
 * links to them and their kept text, and lowers the start mark (see eraseRows).
 * So no other tab's commit lands partway, and a closed tab leaves all or
 * nothing. It ignores the include/exclude filter: a stored fact always goes.
 */
export function createIdbErase(
  store: IndexeddbStore,
): (quads: readonly rdfjs.Quad[], quadIds: readonly string[]) => Promise<void> {
  return (quads, quadIds) =>
    store.applyPatch({ insertions: [], deletions: [...quads] }, undefined, {
      chunks: {
        chunkStoreName: store.options.chunkStoreName ?? "search_chunks",
        deleteQuadIds: [...quadIds],
        records: [],
      },
      erase: { recordStoreName: provenanceStoreNameOf(store), quadIds },
    });
}
