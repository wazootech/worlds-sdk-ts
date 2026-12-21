import {
  normalizeRrfScore,
  type SearchMode,
  type SearchResult,
} from "@wazootech/worlds-sdk/search-index";
import type { VectorSearchHit } from "./vector-search/mod.ts";

interface RankedCandidate {
  score: number;
  result: SearchResult;
}

/** RankedVectorList is one model's nearest hits, best first. */
export interface RankedVectorList {
  /** modelId names the model; absent for a world with one unnamed `embeddingService`. */
  modelId?: string;
  hits: VectorSearchHit[];
}

/**
 * fuseRankedLists merges the keyword list and each model's vector list into
 * the final ranked result set (contract D7, hybrid factor):
 *
 * - Keyword-only: every hit is `rrf` with its normalized keyword rank score.
 * - One vector list alone (semantic): every hit is `cosine` with `max(0, cosine)`.
 * - Otherwise: every hit is `rrf` with the mean of its normalized ranks over
 *   the lists that returned hits, where a list without the hit adds 0. With
 *   one model this is the keyword and vector mean: rank 0 in both scores 1,
 *   and a hit in one list scores at most 0.5. Best score first (stable).
 *
 * `mode` reports what actually ran so consumers never assume semantic. A hit
 * names its model when exactly one named model's list returned hits.
 */
export function fuseRankedLists(
  keywordHits: Array<SearchResult & { rankIndex: number }>,
  vectorLists: readonly RankedVectorList[],
): { results: RankedCandidate[]; mode: SearchMode } {
  const lists = vectorLists.filter((list) => list.hits.length > 0);
  if (lists.length === 0) {
    return {
      mode: "keyword",
      results: keywordHits.map((hit) => ({ score: hit.score, result: hit })),
    };
  }
  const sole = lists.length === 1 ? lists[0]!.modelId : undefined;
  const named = (hit: VectorSearchHit) => hitToSearchResult(hit, sole);
  if (keywordHits.length === 0 && lists.length === 1) {
    const results = lists[0]!.hits.map((hit) => ({
      score: clampCosine(hit.score),
      result: named(hit),
    }));
    return { mode: "semantic", results };
  }
  const listCount = lists.length + (keywordHits.length > 0 ? 1 : 0);
  const byId = new Map<string, RankedCandidate>();
  const addList = (list: { result: SearchResult; rank: number }[]) => {
    const seen = new Set<string>();
    for (const { result, rank } of list) {
      // Repeated text has one id, and counts once, at its best rank.
      if (seen.has(result.id)) continue;
      seen.add(result.id);
      const known = byId.get(result.id);
      const score = (known?.score ?? 0) + normalizeRrfScore(rank) / listCount;
      const model = known?.result.model ?? result.model;
      byId.set(result.id, {
        score,
        result: {
          ...result,
          score,
          scoreType: "rrf",
          ...(model === undefined ? {} : { model }),
        },
      });
    }
  };
  for (const list of lists) {
    addList(list.hits.map((hit, rank) => ({ result: named(hit), rank })));
  }
  // The keyword hits come last, so a hit in both kinds has its stored text.
  addList(
    keywordHits.map(({ rankIndex, ...result }) => ({
      result,
      rank: rankIndex,
    })),
  );
  const results = [...byId.values()];
  // Stable descending order by emitted score.
  results.sort((a, b) => b.score - a.score);
  return { mode: keywordHits.length > 0 ? "hybrid" : "semantic", results };
}

function hitToSearchResult(
  hit: VectorSearchHit,
  model: string | undefined,
): SearchResult {
  return {
    id: hit.id,
    subject: hit.metadata?.subject ?? "",
    predicate: hit.metadata?.predicate ?? "",
    graph: hit.metadata?.graph ?? "",
    text: hit.metadata?.value ?? "",
    score: clampCosine(hit.score),
    scoreType: "cosine",
    ...(model === undefined ? {} : { model }),
  };
}

/** Vectorize returns cosine similarity in [-1, 1]; clamp to the contract [0, 1]. */
function clampCosine(score: number): number {
  return Math.max(0, Math.min(1, score));
}
