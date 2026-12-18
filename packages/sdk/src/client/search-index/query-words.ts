/**
 * FTS_STOPWORDS are filler words that keyword search drops from a query, in
 * every store.
 */
export const FTS_STOPWORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "been",
  "being",
  "but",
  "by",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "me",
  "my",
  "not",
  "of",
  "on",
  "or",
  "our",
  "please",
  "that",
  "the",
  "their",
  "these",
  "those",
  "this",
  "to",
  "us",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "you",
  "your",
]);

/**
 * queryWords splits a keyword query into the words every store searches for.
 *
 * Each word is lowercased, and anything other than letters, numbers and
 * combining marks becomes a space, as the FTS5 unicode61 tokenizer splits
 * stored text: "covid-19" becomes the phrase "covid 19". Stopwords are
 * dropped, unless every word is one: then all words are kept, so "what is
 * the" still searches. An empty result means there is nothing to search.
 */
export function queryWords(query: string): string[] {
  const words = query
    .split(/\s+/)
    .map((word) =>
      word
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
        .trim(),
    )
    .filter((word) => word.length > 0);

  // "it's" is the filler word "its", not the phrase "it s".
  const contentWords = words.filter(
    (word) => !FTS_STOPWORDS.has(word.replaceAll(" ", "")),
  );
  return contentWords.length > 0 ? contentWords : words;
}
