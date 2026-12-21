import {
  deleteVectorIds,
  listWorldVectorIds,
} from "@/cloudflare/search-index/vector-search/world-vector-ids.ts";
import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import type { VectorSearchEntry } from "@/cloudflare/search-index/vector-search/mod.ts";
import {
  emptyVectorSyncReport,
  recordVectorSyncError,
  type VectorSyncReport,
} from "@/cloudflare/search-index/vector-sync-report.ts";
import {
  type ProjectSearchChunksOptions,
  vectorSyncEnabled,
} from "@/cloudflare/search-index/project-search-chunks-options.ts";

/**
 * syncVectors upserts embedded vectors into the outside-D1 vector index and
 * reports the outcome. A failed upsert does not throw (the D1 write already
 * committed); it is counted so callers and logs can see the drift.
 */
export async function syncVectors(
  options: ProjectSearchChunksOptions,
  entries: VectorSearchEntry[],
): Promise<VectorSyncReport> {
  const report = emptyVectorSyncReport(vectorSyncEnabled(options));
  if (entries.length === 0 || !options.vectorSearch) return report;
  report.attempted = entries.length;
  try {
    await options.vectorSearch.upsert(entries);
    report.upserted = entries.length;
  } catch (error) {
    report.failedUpserts = entries.length;
    recordVectorSyncError(report, "upsert", error);
  }
  return report;
}

/**
 * purgeWorldVectors deletes every vector of this client's world (worlds-cloudflare#71 item 3), by id: Vectorize can
 * only delete by id (worlds-cloudflare#165). Vector ids derive from chunk content, so `listing` must be the world's ids
 * as read before a wipe; without one, the ids are read now, which is right only while the chunk rows still exist.
 * Used by replace-import wipes and by reindex. A failure leaves stale vectors behind; it is counted, not thrown.
 */
export async function purgeWorldVectors(
  options: ProjectSearchChunksOptions,
  listing?: Promise<string[]>,
): Promise<VectorSyncReport> {
  const report = emptyVectorSyncReport(vectorSyncEnabled(options));
  if (!vectorSyncEnabled(options) || !options.vectorSearch) return report;
  try {
    const ids = await (listing ??
      listWorldVectorIds(options.connection, options.worldId));
    await deleteVectorIds(options.vectorSearch, ids);
  } catch (error) {
    report.staleDeleteFailures += 1;
    recordVectorSyncError(report, "purge-world", error);
  }
  return report;
}

/**
 * deleteStaleVectors removes vectors for chunk rows being refreshed, computed
 * deterministically from the chunk quad ids before the D1 rows are replaced.
 * A failure leaves stale vectors behind; it is counted, not thrown.
 */
export async function deleteStaleVectors(
  options: ProjectSearchChunksOptions,
  quadIds: string[],
  chunkSize: number,
): Promise<VectorSyncReport> {
  const report = emptyVectorSyncReport(vectorSyncEnabled(options));
  if (!vectorSyncEnabled(options) || !options.vectorSearch) return report;
  for (let index = 0; index < quadIds.length; index += chunkSize) {
    const quadIdBatch = quadIds.slice(index, index + chunkSize);
    const ids: string[] = [];
    try {
      const resultSet = await options.connection.execute(
        options.searchQueryBuilder.buildChunkVectorLookupByQuadIds(quadIdBatch),
      );
      for (const row of resultSet.rows) {
        ids.push(
          await buildSearchResultId({
            subject: String(row.subject),
            predicate: String(row.predicate),
            graph: String(row.graph),
            text: String(row.value),
          }),
        );
      }
      if (ids.length > 0) {
        await options.vectorSearch.deleteByIds(ids);
      }
    } catch (error) {
      report.staleDeleteFailures += Math.max(ids.length, 1);
      recordVectorSyncError(report, "delete-stale", error);
    }
  }
  return report;
}
