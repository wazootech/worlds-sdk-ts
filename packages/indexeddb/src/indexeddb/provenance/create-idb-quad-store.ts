import { RdfjsQuadStore } from "@wazootech/worlds-sdk/rdfjs";
import type { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import type { ProjectingCommit } from "@/indexeddb/search-index/idb-projecting-commit.ts";
import { IdbProvenanceStore } from "./idb-provenance-store.ts";

/**
 * createIdbQuadStore is the SDK quad store over IndexedDB. `commit` writes each
 * commit's provenance records in the same transaction as its quads, into an
 * IdbProvenanceStore; history and erase work as RdfjsQuadStore keeps them.
 */
export function createIdbQuadStore(
  store: IndexeddbStore,
  commit: ProjectingCommit,
): RdfjsQuadStore {
  return new RdfjsQuadStore({
    store,
    provenanceStore: new IdbProvenanceStore(store),
    recordingCommit: commit,
    commit: async (patch, context) => {
      await commit(patch, context, false);
    },
  });
}
