import type * as rdfjs from "@rdfjs/types";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import type { EmbeddedChunk } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import { effectiveLookupChunkSize } from "@/cloudflare/d1/d1-batch-executor.ts";
import type { VectorSearchEntry } from "@/cloudflare/search-index/vector-search/mod.ts";
import { listWorldVectorIds } from "@/cloudflare/search-index/vector-search/world-vector-ids.ts";
import {
  DeferredDeletes,
  lookupStaleVectorIds,
} from "@/cloudflare/search-index/vector-search/deferred-deletes.ts";
import {
  purgeWorldVectors,
  syncVectors,
} from "@/cloudflare/search-index/project-search-chunks-vectors.ts";
import {
  type ProjectSearchChunksOptions,
  vectorSyncEnabled,
} from "@/cloudflare/search-index/project-search-chunks-options.ts";
import {
  emptyVectorSyncReport,
  logVectorSyncDrift,
  mergeVectorSyncReports,
  recordVectorSyncError,
  type VectorSyncReport,
} from "@/cloudflare/search-index/vector-sync-report.ts";

/** float32Record copies each model's vector into a Float32Array. */
function float32Record(
  vectors: Record<string, Float32Array | number[]>,
): Record<string, Float32Array> {
  return Object.fromEntries(
    Object.entries(vectors).map(([id, vector]) => [
      id,
      new Float32Array(vector),
    ]),
  );
}

/**
 * D1VectorSync keeps the outside-D1 vector index (Vectorize) in step with the
 * chunk rows the shared commit core writes to D1. D1 batches and Vectorize
 * writes cannot share a transaction, so the vectors are synced after the D1
 * write lands: a failure there is counted and logged as drift, never thrown
 * (D1 stays the source of truth and a reindex repairs it).
 */
export class D1VectorSync {
  /** report accumulates everything this sync did to the vector index. */
  public report: VectorSyncReport;

  private pending: EmbeddedChunk[] = [];

  /** deletes holds vector ids to remove once the new vectors are written (worlds-cloudflare#168). */
  private readonly deletes = new DeferredDeletes();

  /** listing is the world's vector ids as read by snapshot, before a wipe deletes the rows they derive from. */
  private listing?: Promise<string[]>;

  public constructor(private readonly options: ProjectSearchChunksOptions) {
    this.report = emptyVectorSyncReport(vectorSyncEnabled(options));
  }

  /** collect remembers the vectors of chunk rows the core just built. */
  public collect = (rows: readonly EmbeddedChunk[]): void => {
    if (!this.report.enabled) return;
    for (const row of rows) if (row.vector) this.pending.push(row);
  };

  /** flush upserts the collected vectors into the outside-D1 index. */
  public async flush(): Promise<void> {
    const rows = this.pending.splice(0);
    const entries: VectorSearchEntry[] = [];
    for (const { chunk, vector, vectors } of rows) {
      const { subject, predicate, graph, value } = chunk;
      entries.push({
        id: await buildSearchResultId({
          subject,
          predicate,
          graph,
          text: value,
        }),
        vector: new Float32Array(vector!),
        ...(vectors && { vectors: float32Record(vectors) }),
        metadata: {
          // VectorizeVectorSearchIndex stamps and enforces world_id; it is
          // never constructed without one (worlds-cloudflare#41).
          ...(this.options.worldId ? { world_id: this.options.worldId } : {}),
          subject,
          predicate,
          graph,
          value,
        },
      });
    }
    this.merge(await syncVectors(this.options, entries));
    // Delete only after writing, and never an id just written again: deleting
    // first left semantic search empty until Vectorize caught up (#168).
    this.deletes.keep(entries.map((entry) => entry.id));
    if (this.report.enabled) {
      this.merge(await this.deletes.drain(this.options, "delete-stale"));
    }
  }

  /**
   * beforePage runs before each page of a rebuild: the previous page is
   * fully written by now, so its vectors sync, and the vectors of the chunk
   * rows this page is about to replace are removed.
   */
  public beforePage = async (quads: rdfjs.Quad[]): Promise<void> => {
    await this.flush();
    await this.deleteStale(hashQuads(quads));
  };

  /**
   * snapshot reads the world's vector ids before a write that wipes its chunk rows, so purgeWorld can delete them
   * afterwards. A failed read is counted when purgeWorld runs.
   */
  public async snapshot(): Promise<void> {
    if (!this.report.enabled) return;
    const listing = listWorldVectorIds(
      this.options.connection,
      this.options.worldId,
    );
    this.listing = listing;
    await listing.catch(() => {});
  }

  /** purgeWorld deletes every vector of this world now, by the ids snapshot read, or by the current rows. */
  public async purgeWorld(): Promise<void> {
    const listing = this.listing;
    this.listing = undefined;
    this.merge(await purgeWorldVectors(this.options, listing));
  }

  /**
   * reconcile runs after the last flush of a wipe or full rebuild: it deletes
   * the world's earlier vectors, as snapshot read them (or the current rows
   * without one), except those this sync wrote again. An unchanged world loses
   * no vectors, so search never goes without them (worlds-cloudflare#168).
   */
  public async reconcile(): Promise<void> {
    if (!this.report.enabled) return;
    const listing =
      this.listing ??
      listWorldVectorIds(this.options.connection, this.options.worldId);
    this.listing = undefined;
    try {
      this.deletes.add(await listing);
    } catch (error) {
      this.report.staleDeleteFailures += 1;
      recordVectorSyncError(this.report, "purge-world", error);
      return;
    }
    this.merge(await this.deletes.drain(this.options, "purge-world"));
  }

  /** deleteStale queues the vectors of the chunk rows about to be replaced for these quads; the next flush deletes them. */
  public async deleteStale(quadIds: string[]): Promise<void> {
    if (!this.report.enabled) return;
    const chunkSize = effectiveLookupChunkSize(
      this.options.maxLookupChunkSize,
      Boolean(this.options.worldId),
    );
    const report = emptyVectorSyncReport(true);
    this.deletes.add(
      await lookupStaleVectorIds(this.options, quadIds, chunkSize, report),
    );
    this.merge(report);
  }

  /** logDrift logs one structured error when this sync left the index out of step with D1. */
  public logDrift(operation: string): void {
    logVectorSyncDrift(this.report, {
      worldId: this.options.worldId,
      operation,
    });
  }

  private merge(report: VectorSyncReport): void {
    this.report = mergeVectorSyncReports(this.report, report);
  }
}
