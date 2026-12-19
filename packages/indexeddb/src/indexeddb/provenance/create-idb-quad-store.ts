import type { ProvenanceOptions } from "@wazootech/worlds-sdk/quad-store";
import { RdfjsQuadStore } from "@wazootech/worlds-sdk/rdfjs";
import type { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import type { ProjectingCommit } from "@/indexeddb/search-index/idb-projecting-commit.ts";
import { createIdbErase } from "./idb-erase.ts";
import { IdbHistory } from "./idb-history.ts";
import { IdbProvenanceStore } from "./idb-provenance-store.ts";

/**
 * createIdbQuadStore is the SDK quad store over IndexedDB. With provenance on,
 * `commit` writes each commit's provenance records, and with history on the
 * text of the facts it removed, in the same transaction as its quads, and an
 * erase is one transaction too. Records live in an IdbProvenanceStore and
 * history in an IdbHistory, so both survive reopening the database. With
 * provenance off, nothing is recorded.
 */
export function createIdbQuadStore(
  store: IndexeddbStore,
  commit: ProjectingCommit,
  provenance?: ProvenanceOptions,
): RdfjsQuadStore {
  return new RdfjsQuadStore({
    store,
    provenance,
    provenanceStore: new IdbProvenanceStore(store),
    historyLog: new IdbHistory(store),
    recordingCommit: commit,
    commit: async (patch, context) => {
      await commit(patch, context);
    },
    erase: createIdbErase(store),
  });
}
