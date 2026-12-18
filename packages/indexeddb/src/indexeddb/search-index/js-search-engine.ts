/**
 * js-search-engine implements JS-side keyword scoring (TF-IDF) and vector
 * similarity (cosine) for the IndexedDB search index. Since IndexedDB has no
 * built-in FTS or vector search, all scoring runs in JS over the chunk store.
 */

import {
  cosineSimilarity,
  queryWords,
} from "@wazootech/worlds-sdk/search-index";
import type { SearchChunkRecord } from "./idb-chunk-store.ts";
import {
  computeTermFrequencies,
  countPhrase,
  normalizeWords,
} from "./keyword-text.ts";

export { cosineSimilarity };

/**
 * tokenize splits a query into the words the keyword branch scores, the same
 * words every store searches for (see `queryWords`). A word with punctuation
 * inside keeps its parts together: "covid-19" is "covid 19".
 */
export function tokenize(text: string): string[] {
  return queryWords(text);
}

/**
 * computeIdf computes inverse document frequency for query terms across a
 * corpus of normalized chunk texts.
 */
function computeIdf(
  queryTokens: string[],
  corpusTexts: string[],
): Map<string, number> {
  const totalDocs = corpusTexts.length;
  const idf = new Map<string, number>();

  for (const token of queryTokens) {
    let docCount = 0;
    for (const text of corpusTexts) {
      if (text.includes(token)) {
        docCount++;
      }
    }
    // Standard IDF with smoothing: log((1 + N) / (1 + df)) + 1
    idf.set(token, Math.log((1 + totalDocs) / (1 + docCount)) + 1);
  }

  return idf;
}

/**
 * keywordScore computes a TF-IDF score for one normalized chunk text against query tokens.
 */
function keywordScore(
  text: string,
  queryTokens: string[],
  idf: Map<string, number>,
): number {
  const tf = computeTermFrequencies(text.split(" "));
  const maxTf = Math.max(1, ...tf.values());

  let score = 0;
  for (const token of queryTokens) {
    const termFreq = countPhrase(text, token);
    const normalizedTf = termFreq / maxTf;
    const tokenIdf = idf.get(token) ?? 1;
    score += normalizedTf * tokenIdf;
  }

  return score;
}

/**
 * SearchResultRow is one chunk matched by a search branch. Before fusion,
 * `keywordScore` is TF-IDF and `vectorScore` is cosine similarity; after
 * fusion they are each branch's RRF contribution (see `fuseWithRrf`).
 */
export interface SearchResultRow {
  chunkId: number;
  subject: string;
  predicate: string;
  graph: string;
  value: string;
  keywordRank?: number;
  vectorRank?: number;
  keywordScore?: number;
  vectorScore?: number;
  /** fusedScore is the RRF sum of both branches, set only by `fuseWithRrf`. */
  fusedScore?: number;
}

/**
 * searchKeyword performs JS-side TF-IDF keyword search over all chunks.
 * Returns results ranked by TF-IDF score, with ranks assigned by position.
 */
export function searchKeyword(
  query: string,
  chunks: SearchChunkRecord[],
  limit: number,
  filter?: {
    subjects?: string[];
    predicates?: string[];
    graphs?: string[];
  },
): SearchResultRow[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const texts = chunks.map((chunk) => normalizeWords(chunk.fts_value));
  const idf = computeIdf(queryTokens, texts);

  const scored: SearchResultRow[] = [];

  for (const [index, chunk] of chunks.entries()) {
    // Apply QuadFilter-style inclusion filtering
    if (filter?.subjects?.length && !filter.subjects.includes(chunk.subject)) {
      continue;
    }
    if (
      filter?.predicates?.length &&
      !filter.predicates.includes(chunk.predicate)
    ) {
      continue;
    }
    if (filter?.graphs?.length && !filter.graphs.includes(chunk.graph)) {
      continue;
    }

    const score = keywordScore(texts[index]!, queryTokens, idf);
    if (score > 0) {
      scored.push({
        chunkId: chunk.id!,
        subject: chunk.subject,
        predicate: chunk.predicate,
        graph: chunk.graph,
        value: chunk.value,
        keywordScore: score,
      });
    }
  }

  // Sort by keyword score descending, assign ranks
  scored.sort((a, b) => (b.keywordScore ?? 0) - (a.keywordScore ?? 0));

  return scored.slice(0, limit).map((row, index) => ({
    ...row,
    keywordRank: index + 1,
  }));
}

/**
 * searchVector performs JS-side cosine similarity vector search over all chunks
 * that have embeddings. Returns results ranked by similarity.
 */
export function searchVector(
  queryVector: number[],
  chunks: SearchChunkRecord[],
  limit: number,
  filter?: {
    subjects?: string[];
    predicates?: string[];
    graphs?: string[];
  },
): SearchResultRow[] {
  if (queryVector.length === 0) return [];

  const scored: SearchResultRow[] = [];

  for (const chunk of chunks) {
    // A chunk embedded at another width (an older embedder) cannot match.
    if (chunk.vector?.length !== queryVector.length) continue;

    // Apply QuadFilter-style inclusion filtering
    if (filter?.subjects?.length && !filter.subjects.includes(chunk.subject)) {
      continue;
    }
    if (
      filter?.predicates?.length &&
      !filter.predicates.includes(chunk.predicate)
    ) {
      continue;
    }
    if (filter?.graphs?.length && !filter.graphs.includes(chunk.graph)) {
      continue;
    }

    const similarity = cosineSimilarity(queryVector, chunk.vector);
    if (similarity > 0) {
      scored.push({
        chunkId: chunk.id!,
        subject: chunk.subject,
        predicate: chunk.predicate,
        graph: chunk.graph,
        value: chunk.value,
        vectorScore: similarity,
      });
    }
  }

  // Sort by vector score descending, assign ranks
  scored.sort((a, b) => (b.vectorScore ?? 0) - (a.vectorScore ?? 0));

  return scored.slice(0, limit).map((row, index) => ({
    ...row,
    vectorRank: index + 1,
  }));
}
