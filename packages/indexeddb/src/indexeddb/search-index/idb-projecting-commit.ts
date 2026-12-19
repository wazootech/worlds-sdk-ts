import type {
  Patch,
  QuadFilter,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import { prepareCommit } from "@wazootech/worlds-sdk/search-index";
import {
  planStoredProvenance,
  type RecordedProvenance,
} from "@wazootech/worlds-sdk/rdfjs";
import { provenanceStoreNameOf } from "@/indexeddb/provenance/idb-provenance-store.ts";
import type { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { quadKey } from "@/indexeddb/rdfjs-store/quad-record.ts";
import { readLastRecord } from "@/indexeddb/rdfjs-store/read-touched.ts";
import { findStoredQuadKeys } from "@/indexeddb/rdfjs-store/stored-quad-keys.ts";
import type { IdbChunkStore } from "./idb-chunk-store.ts";
import {
  type ProjectorOptions,
  toChunkRecords,
} from "./idb-search-index-projector.ts";

/** ProjectingCommitOptions wires the quad store, the chunk store, and the indexing mode. */
export interface ProjectingCommitOptions extends QuadFilter {
  /** store is the quad store every commit writes to. */
  store: IndexeddbStore;

  /** chunkStore holds the search chunks kept in step with the quads. Same database as `store`. */
  chunkStore: IdbChunkStore;

  /**
   * projector chunks and embeds the novel quads of a commit. Without it (no
   * text splitter) a commit writes no chunks and never reindexes, but still
   * applies the filter and drops the chunks of deleted quads.
   */
  projector?: ProjectorOptions;

  /**
   * searchIndexOnImport is the indexing mode. Defaults to "incremental", the
   * default of every worlds backend; "disabled" writes no chunks on commit (only
   * a reindex does) but still drops the chunks of deleted quads.
   */
  searchIndexOnImport?: SearchIndexOnImport;

  /** reindex rebuilds every chunk from the stored quads (a deferred import runs it once). */
  reindex?: () => Promise<unknown>;

  /**
   * provenance turns provenance on: every commit writes its records (see
   * planStoredProvenance) to the store's provenance object store, in the same
   * transaction as its quads.
   */
  provenance?: boolean;
}

/**
 * ProjectingCommit commits one patch and returns the provenance it recorded.
 * Recording, it also keeps the text of the facts it records as removed, if
 * history is on, in the same transaction. With `record` false it records
 * none, as erasing needs; with `endHistory` it also turns history off, as a
 * write made with provenance off must, since no past state is complete.
 */
export type ProjectingCommit = (
  patch: Patch,
  context?: TransactionContext,
  record?: boolean,
  endHistory?: boolean,
) => Promise<RecordedProvenance>;

/**
 * createProjectingCommit returns the commit function for the IndexedDB quad
 * store. In "incremental" and "deferred" mode it keeps chunks in step with
 * quads through the shared pre-write step (`prepareCommit`), which runs, in
 * order and before any write:
 *
 * 0. the include/exclude filter on both sides of the patch, as the SQL core
 *    does: a quad outside the filter is neither stored nor projected, so a
 *    commit and a reindex agree;
 * 1. the indexing plan, the novel-quad selection (looked up only when this
 *    commit projects, since the store dedupes its own writes), and the
 *    chunking and embedding of the novel quads (an embedding failure throws
 *    here, by default, before anything is written);
 * 2. this function then works out the commit's provenance records, if on, from
 *    what the store holds, and writes the quads, the deleted quads' chunks (all chunks on a replace
 *    import), the new chunk rows, the records and, with history on, the text
 *    of removed facts in ONE IndexedDB readwrite transaction;
 * 3. a deferred import reindexes once afterwards instead of projecting.
 *
 * Embedding is step 1 because a transaction auto-commits across an await of a
 * non-IndexedDB promise, so it cannot wait on the embedding service. The commit
 * is atomic: a failed write leaves the prior quads and chunks. In "disabled"
 * mode (or with no projector) no chunk is written, but the same transaction
 * still drops the chunks of deleted quads and of a replace wipe, as the SQL
 * backends do, so no row is orphaned.
 */
export function createProjectingCommit(
  options: ProjectingCommitOptions,
): ProjectingCommit {
  const { store, chunkStore, projector } = options;
  return async (patch, context, record = true, endHistory = false) => {
    // ftsValueOf and vectorDimensions are not forwarded on purpose: either
    // would change the vectors IndexedDB stores (see buildChunkRecords).
    const { prepared, plan, novel, rows, replacing } = await prepareCommit(
      patch,
      {
        context,
        searchIndexOnImport: options.searchIndexOnImport,
        include: options.include,
        exclude: options.exclude,
        keyOf: (quad) => quadKey(quad),
        lookupExisting: (keys) => findStoredQuadKeys(store, keys),
        selectNovel: "when-projecting",
        projection: projector && {
          textSplitter: projector.textSplitter,
          embeddingService: projector.embeddingService,
        },
      },
    );

    const filtered: Patch = {
      ...patch,
      insertions: prepared.insertions,
      deletions: prepared.deletions,
    };
    const storeName = provenanceStoreNameOf(store);
    const recording = options.provenance && record;
    let recorded: RecordedProvenance = { removed: [] };
    await store.applyPatch(filtered, context, {
      chunks: {
        chunkStoreName: chunkStore.chunkStoreName,
        clear: replacing,
        deleteQuadIds: [...prepared.deletionIds, ...novel.novelQuadIds],
        records: toChunkRecords(rows),
      },
      provenance: recording ? { storeName, records: [] } : undefined,
      history: recording || endHistory ? { end: endHistory } : undefined,
      plan: recording
        ? async (stored, tx) => {
            const last = await readLastRecord(tx.objectStore(storeName));
            const planned = await planStoredProvenance(
              stored,
              filtered,
              context,
              last?.recordedAt,
            );
            const { records, ...rest } = planned;
            recorded = rest;
            return {
              provenance: { storeName, records },
              history: endHistory ? { end: true } : { removed: rest.removed },
            };
          }
        : undefined,
    });
    if (plan.reindexAfterCommit && projector) await options.reindex?.();
    return recorded;
  };
}
