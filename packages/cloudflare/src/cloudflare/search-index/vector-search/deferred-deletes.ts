import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import type { ProjectSearchChunksOptions } from "@/cloudflare/search-index/project-search-chunks-options.ts";
import {
  emptyVectorSyncReport,
  recordVectorSyncError,
  type VectorSyncReport,
} from "@/cloudflare/search-index/vector-sync-report.ts";
import { deleteVectorIds } from "@/cloudflare/search-index/vector-search/world-vector-ids.ts";

/**
 * lookupStaleVectorIds reads the vector ids of the chunk rows about to be
 * replaced for these quads, before the rows change. A failed read is counted.
 */
export async function lookupStaleVectorIds(
  options: ProjectSearchChunksOptions,
  quadIds: string[],
  chunkSize: number,
  report: VectorSyncReport,
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < quadIds.length; index += chunkSize) {
    try {
      const { rows } = await options.connection.execute(
        options.searchQueryBuilder.buildChunkVectorLookupByQuadIds(
          quadIds.slice(index, index + chunkSize),
        ),
      );
      for (const row of rows) {
        ids.push(
          await buildSearchResultId({
            subject: String(row.subject),
            predicate: String(row.predicate),
            graph: String(row.graph),
            text: String(row.value),
          }),
        );
      }
    } catch (error) {
      report.staleDeleteFailures += 1;
      recordVectorSyncError(report, "delete-stale", error);
    }
  }
  return ids;
}

/**
 * DeferredDeletes holds vector ids to delete and deletes them only after the
 * new vectors are written, skipping any id just written again. Deleting first
 * and re-adding the same id left a window, a minute or more on Vectorize,
 * where semantic search found nothing (worlds-cloudflare#168).
 */
export class DeferredDeletes {
  /** kept is every id written during this sync: never deleted afterwards. */
  private readonly kept = new Set<string>();
  private readonly due = new Set<string>();

  /** keep marks ids as written, so a pending delete skips them. */
  public keep(ids: Iterable<string>): void {
    for (const id of ids) this.kept.add(id);
  }

  /** add queues ids for the next drain. */
  public add(ids: Iterable<string>): void {
    for (const id of ids) this.due.add(id);
  }

  /** drain deletes the queued ids that were not written again, and counts a failure. */
  public async drain(
    options: ProjectSearchChunksOptions,
    label: string,
  ): Promise<VectorSyncReport> {
    const report = emptyVectorSyncReport(true);
    const ids = [...this.due].filter((id) => !this.kept.has(id));
    this.due.clear();
    if (ids.length === 0 || !options.vectorSearch) return report;
    try {
      await deleteVectorIds(options.vectorSearch, ids);
    } catch (error) {
      report.staleDeleteFailures += ids.length;
      recordVectorSyncError(report, label, error);
    }
    return report;
  }
}
