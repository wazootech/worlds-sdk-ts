/**
 * rrf-fusion combines the keyword and vector branches of a hybrid search with
 * Reciprocal Rank Fusion, and picks the score a search result carries.
 */

import { DEFAULT_RRF_K } from "@wazootech/worlds-sdk/search-index";
import type { SearchResultRow } from "./js-search-engine.ts";

/**
 * RRF_K is the constant used in Reciprocal Rank Fusion: score = 1 / (k + rank).
 * It is the SDK's DEFAULT_RRF_K, shared by every store.
 */
export const RRF_K = DEFAULT_RRF_K;

/** rrfContribution is one branch's RRF share for a row at `rank`. */
function rrfContribution(rank: number | undefined): number {
  return 1 / (RRF_K + (rank ?? 0));
}

/**
 * fuseWithRrf combines keyword and vector results using Reciprocal Rank Fusion.
 * Each row's `keywordScore` and `vectorScore` become that branch's RRF
 * contribution, 1/(k + rank), or 0 when the branch did not return the row.
 * `fusedScore` holds their sum, and rows are ranked by it.
 */
export function fuseWithRrf(
  keywordResults: SearchResultRow[],
  vectorResults: SearchResultRow[],
  limit: number,
): SearchResultRow[] {
  const fused = new Map<number, SearchResultRow>();

  for (const row of keywordResults) {
    fused.set(row.chunkId, {
      ...row,
      keywordScore: rrfContribution(row.keywordRank),
      vectorScore: 0,
    });
  }

  for (const row of vectorResults) {
    const vectorScore = rrfContribution(row.vectorRank);
    const existing = fused.get(row.chunkId);
    if (existing) {
      existing.vectorRank = row.vectorRank;
      existing.vectorScore = vectorScore;
    } else {
      fused.set(row.chunkId, { ...row, keywordScore: 0, vectorScore });
    }
  }

  const results = [...fused.values()].map((row) => ({
    ...row,
    fusedScore: (row.keywordScore ?? 0) + (row.vectorScore ?? 0),
  }));
  results.sort((a, b) => b.fusedScore - a.fusedScore);
  return results.slice(0, limit);
}

/**
 * resultScore is the score a search result carries: the RRF sum for a fused
 * row, otherwise the score of the one branch that returned it (TF-IDF for
 * keyword-only, cosine similarity for vector-only).
 */
export function resultScore(row: SearchResultRow): number {
  return row.fusedScore ?? row.keywordScore ?? row.vectorScore ?? 0;
}
