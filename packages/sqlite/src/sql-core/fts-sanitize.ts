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
 * sanitizeFtsQuery turns user input into a safe FTS5 query: every word becomes
 * one quoted string, so nothing in the input is read as FTS5 syntax, and filler
 * words are dropped.
 *
 * Only letters, numbers and combining marks stay. Other characters become a
 * space, because the unicode61 tokenizer splits stored text there too: it
 * stores "covid-19" as "covid" and "19", and the quoted string "covid 19"
 * matches those two next to each other. Removing the hyphen would search for
 * "covid19", which is never stored.
 *
 * Returns an empty string when the query contains no searchable tokens
 * (e.g. pure punctuation); callers must treat that as "no keyword match"
 * rather than emitting `MATCH ""` (which crashes FTS5).
 */
export function sanitizeFtsQuery(query: string): string {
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
  return (contentWords.length > 0 ? contentWords : words)
    .map((word) => `"${word}"`)
    .join(" ");
}
