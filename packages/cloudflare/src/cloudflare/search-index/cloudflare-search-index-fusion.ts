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

/**
 * fuseRankedLists merges the keyword and vector ranked lists into the final
 * ranked result set (contract D7, hybrid factor):
 *
 * - Keyword-only: every hit is `rrf` with its normalized keyword rank score.
 * - Vec-only (semantic): every hit is `cosine` with `max(0, cosine)`.
 * - Hybrid: every hit is `rrf` with the mean of its normalized ranks in the two
 *   lists, where a list without the hit adds 0. Rank 0 in both lists scores 1,
 *   and a hit in one list scores at most 0.5. A cosine never ranks next to
 *   these, because the two scales do not compare. Best score first (stable).
 *
 * `mode` reports what actually ran so consumers never assume semantic.
 */
export function fuseRankedLists(
  keywordHits: Array<SearchResult & { rankIndex: number }>,
  vectorHits: VectorSearchHit[],
): { results: RankedCandidate[]; mode: SearchMode } {
  if (vectorHits.length === 0) {
    return {
      mode: "keyword",
      results: keywordHits.map((hit) => ({ score: hit.score, result: hit })),
    };
  }

  if (keywordHits.length === 0) {
    const results = vectorHits.map((hit) => ({
      score: clampCosine(hit.score),
      result: hitToSearchResult(hit),
    }));
    return { mode: "semantic", results };
  }

  const byId = new Map<string, RankedCandidate>();
  const addList = (list: { result: SearchResult; rank: number }[]) => {
    const seen = new Set<string>();
    for (const { result, rank } of list) {
      // Repeated text has one id, and counts once, at its best rank.
      if (seen.has(result.id)) continue;
      seen.add(result.id);
      const score =
        (byId.get(result.id)?.score ?? 0) + normalizeRrfScore(rank) / 2;
      byId.set(result.id, {
        score,
        result: { ...result, score, scoreType: "rrf" },
      });
    }
  };
  addList(
    vectorHits.map((hit, rank) => ({ result: hitToSearchResult(hit), rank })),
  );
  // The keyword hits come second, so a hit in both lists has its stored text.
  addList(
    keywordHits.map(({ rankIndex, ...result }) => ({
      result,
      rank: rankIndex,
    })),
  );
  const results = [...byId.values()];

  // Stable descending order by emitted score.
  results.sort((a, b) => b.score - a.score);
  return { mode: "hybrid", results };
}

function hitToSearchResult(hit: VectorSearchHit): SearchResult {
  return {
    id: hit.id,
    subject: hit.metadata?.subject ?? "",
    predicate: hit.metadata?.predicate ?? "",
    graph: hit.metadata?.graph ?? "",
    text: hit.metadata?.value ?? "",
    score: clampCosine(hit.score),
    scoreType: "cosine",
  };
}

/** Vectorize returns cosine similarity in [-1, 1]; clamp to the contract [0, 1]. */
function clampCosine(score: number): number {
  return Math.max(0, Math.min(1, score));
}
