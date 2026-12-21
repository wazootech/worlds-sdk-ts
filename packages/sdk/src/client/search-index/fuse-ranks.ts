import { DEFAULT_RRF_K, normalizeRrfScore } from "./rrf-score.ts";

/**
 * fuseRanks merges ranked lists of result ids into one score per id, on the
 * hosted search contract's [0, 1] scale. An id's score is the mean, over all
 * the lists, of its normalized rank in each (`k / (k + rank)`), where a list
 * without the id adds 0. So rank 0 in every list scores 1, and an id found in
 * one of n lists scores at most 1/n. An id repeated within a list counts once,
 * at its best rank.
 *
 * Every store merges the same way, whether the lists are keyword and vector
 * results or the vector results of several embedding models. Ranks compare
 * across models where raw cosine scores do not.
 *
 * @param lists ranked lists of ids, best first.
 * @param k reciprocal rank fusion constant, {@link DEFAULT_RRF_K} by default.
 * @returns each id's score, in order of first appearance; sort by score to rank.
 */
export function fuseRanks(
  lists: readonly (readonly string[])[],
  k: number = DEFAULT_RRF_K,
): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    const seen = new Set<string>();
    list.forEach((id, rank) => {
      if (seen.has(id)) return;
      seen.add(id);
      const share = normalizeRrfScore(rank, k) / lists.length;
      scores.set(id, (scores.get(id) ?? 0) + share);
    });
  }
  return scores;
}
