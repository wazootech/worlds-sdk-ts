import {
  buildSearchResultId,
  cosineSimilarity,
  type SearchRequest,
} from "@wazootech/worlds-sdk/search-index";
import type { CloudflareSearchIndexOptions } from "./cloudflare-search-index-options.ts";
import { filterVectorHits } from "./filter-vector-hits.ts";
import { keepStoredHits } from "./keep-stored-hits.ts";
import {
  type FilterCandidate,
  readFilterCandidates,
} from "./read-filter-candidates.ts";
import type { VectorSearchHit } from "./vector-search/mod.ts";

/**
 * searchVectors returns the chunks nearest to the request's query, best first,
 * at most `topK`. The vector index can only filter on `world_id`, so a filter
 * that leaves few chunks is answered by scoring those chunks here. Any other
 * filter runs on the index's nearest `topK` chunks of the whole world, and
 * chunks of deleted facts are dropped from those.
 */
export async function searchVectors(
  options: CloudflareSearchIndexOptions,
  request: SearchRequest,
  topK: number,
): Promise<VectorSearchHit[]> {
  const { embeddingService, vectorSearch, worldId } = options;
  if (!embeddingService || !vectorSearch) return [];

  const [embedded, candidates] = await Promise.all([
    embeddingService.embed([request.query]),
    vectorSearch.getByIds
      ? readFilterCandidates(options, request).catch(warnNotExact)
      : undefined,
  ]);
  if (!embedded[0]) return [];
  const queryVector = Array.from(new Float32Array(embedded[0]));

  if (candidates) {
    const hits = await scoreCandidates(options, queryVector, candidates).catch(
      warnNotExact,
    );
    if (hits) return hits.slice(0, topK);
  }
  const nearest = await vectorSearch.query(queryVector, {
    topK,
    ...(worldId ? { filter: { world_id: worldId } } : {}),
  });
  return keepStoredHits(options, filterVectorHits(nearest, request));
}

/** scoreCandidates ranks every candidate that has a vector. The index does the same with cosine. */
async function scoreCandidates(
  { vectorSearch }: CloudflareSearchIndexOptions,
  queryVector: number[],
  candidates: FilterCandidate[],
): Promise<VectorSearchHit[] | undefined> {
  const byId = new Map<string, FilterCandidate>();
  for (const candidate of candidates) {
    const { value: text, ...fact } = candidate;
    byId.set(await buildSearchResultId({ ...fact, text }), candidate);
  }
  const stored = await vectorSearch?.getByIds?.([...byId.keys()]);
  return stored
    ?.map(({ id, vector }) => ({
      id,
      score: cosineSimilarity(queryVector, vector),
      metadata: { ...byId.get(id)! },
    }))
    .sort((a, b) => b.score - a.score);
}

function warnNotExact(error: unknown): undefined {
  console.warn(
    "[Search Warning] could not score the filtered facts; filtering the nearest vectors instead",
    error,
  );
}
