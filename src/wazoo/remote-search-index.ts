import {
  type Client,
  reindexWorld,
  searchWorld,
} from "@wazootech/worlds-client";
import type {
  ReindexRequest,
  ReindexResponse,
  SearchIndexInterface,
  SearchRequest,
  SearchResponse,
} from "@/client/search-index/mod.ts";

/** MAX_SEARCH_LIMIT is the largest `limit` the search API accepts. */
const MAX_SEARCH_LIMIT = 100;

/**
 * RemoteSearchIndex implements SearchIndexInterface by delegating to the Worlds
 * data-plane API via @wazootech/worlds-client.
 *
 * Limitations vs local backends:
 * - `search` returns at most 100 results. `topK` is sent as the API's `limit`,
 *   which caps the results after ranking.
 * - `reindex` QuadFilter and readPageSize are ignored. A large world is
 *   reindexed in windows, and each call runs one window.
 */
export class RemoteSearchIndex implements SearchIndexInterface {
  constructor(
    private readonly client: Client,
    private readonly worldId: string,
  ) {}

  async search(request: SearchRequest): Promise<SearchResponse> {
    const result = await searchWorld({
      client: this.client,
      path: { worldId: this.worldId },
      body: {
        query: request.query,
        limit:
          request.topK === undefined
            ? undefined
            : Math.min(request.topK, MAX_SEARCH_LIMIT),
        minScore: request.minScore,
        filter: { include: request.include, exclude: request.exclude },
      },
    });

    if (result.error) {
      throw new Error(
        `Search failed: ${result.error.error.code} — ${result.error.error.message}`,
      );
    }

    return {
      mode: result.data.mode,
      results: result.data.results.map((r) => ({
        id: r.id,
        subject: r.subject,
        predicate: r.predicate,
        graph: r.graph ?? "",
        text: r.content,
        score: r.score ?? 0,
        scoreType: r.scoreType,
      })),
    };
  }

  async reindex(_request?: ReindexRequest): Promise<ReindexResponse> {
    const result = await reindexWorld({
      client: this.client,
      path: { worldId: this.worldId },
    });

    if (result.error) {
      throw new Error(
        `Reindex failed: ${result.error.error.code} — ${result.error.error.message}`,
      );
    }

    return {
      processedQuadCount: result.data.processedQuadCount,
      chunkRowCount: result.data.chunkRowCount,
    };
  }
}
