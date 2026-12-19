import { rekeyQuads } from "@/indexeddb/rdfjs-store/rekey-quads.ts";

/**
 * DB_VERSION is the one schema version both stores open the database at.
 * Version 3 re-keys quads to the engine's termKey (see rekeyQuads). Version 4
 * adds the provenance object store, and version 5 the two history stores.
 */
export const DB_VERSION = 5;

/** HISTORY_START_STORE holds the history start mark under the key "mark", as the SQL table `history_start` does. */
export const HISTORY_START_STORE = "history_start";

/** HISTORY_MARK_KEY is the key of the start mark in HISTORY_START_STORE. */
export const HISTORY_MARK_KEY = "mark";

/** HISTORY_REMOVED_STORE holds the text of facts removed while history is on, keyed by quad ID, as `history_removed` does. */
export const HISTORY_REMOVED_STORE = "history_removed";

/** QUADS_INDEX_NAMES are the positional indexes on the quad object store. */
const QUADS_INDEX_NAMES = ["skey", "pkey", "okey", "gkey"] as const;

/** SchemaNames names the object stores the database holds. */
export interface SchemaNames {
  /** quadStoreName is the object store of quads (default "quads"). */
  quadStoreName: string;

  /** chunkStoreName is the object store of search chunks (default "search_chunks"). */
  chunkStoreName: string;

  /** provenanceStoreName is the object store of provenance records (default "provenance"). */
  provenanceStoreName?: string;
}

/**
 * upgradeSchema creates whichever object stores are missing. IndexeddbStore and
 * IdbChunkStore both call it from `onupgradeneeded` at DB_VERSION, so either can
 * open the database first. Opening them at different versions (quads at 1,
 * chunks at 2) left the second open blocked behind the first one's connection,
 * or failing with a VersionError in the other order. A quad store from before
 * version 3 is re-keyed in the same upgrade transaction. Existing data is kept:
 * an upgrade only adds what is missing.
 */
export function upgradeSchema(
  request: IDBOpenDBRequest,
  oldVersion: number,
  names: SchemaNames,
): void {
  const db = request.result;
  if (db.objectStoreNames.contains(names.quadStoreName)) {
    if (oldVersion < 3) {
      rekeyQuads(request.transaction!.objectStore(names.quadStoreName));
    }
  } else {
    const quads = db.createObjectStore(names.quadStoreName, { keyPath: "key" });
    for (const indexName of QUADS_INDEX_NAMES) {
      quads.createIndex(indexName, indexName);
    }
  }
  if (!db.objectStoreNames.contains(names.chunkStoreName)) {
    const chunks = db.createObjectStore(names.chunkStoreName, {
      keyPath: "id",
      autoIncrement: true,
    });
    chunks.createIndex("quad_id", "quad_id");
  }
  createProvenanceStore(db, names.provenanceStoreName ?? "provenance");
  if (!db.objectStoreNames.contains(HISTORY_START_STORE)) {
    db.createObjectStore(HISTORY_START_STORE);
  }
  if (!db.objectStoreNames.contains(HISTORY_REMOVED_STORE)) {
    db.createObjectStore(HISTORY_REMOVED_STORE, { keyPath: "quadId" });
  }
}

/**
 * createProvenanceStore creates the provenance object store if it is missing.
 * Records get an increasing key, so key order is the order they were made in.
 */
function createProvenanceStore(db: IDBDatabase, name: string): void {
  if (db.objectStoreNames.contains(name)) return;
  const records = db.createObjectStore(name, { autoIncrement: true });
  records.createIndex("quadId", "quadId");
  records.createIndex("supersedesQuadId", "supersedesQuadId");
}
