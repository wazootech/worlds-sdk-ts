/**
 * normalizeWords lowercases text and leaves one space between its runs of
 * letters, numbers and combining marks, as the FTS5 tokenizer of the SQL
 * backends splits it: "covid-19," becomes "covid 19". Queries and stored text
 * both go through it, so they always split in the same places.
 */
export function normalizeWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

/**
 * countPhrase counts how often the words of `phrase` are in `text`, next to each
 * other and in order. Both must be normalized.
 */
export function countPhrase(text: string, phrase: string): number {
  // Every word has its own space on both sides, so two matches can touch.
  const spaced = (words: string) => ` ${words.replaceAll(" ", "  ")} `;
  return spaced(text).split(spaced(phrase)).length - 1;
}

/**
 * computeTermFrequencies computes raw term frequency for a tokenized document.
 */
export function computeTermFrequencies(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const token of tokens) {
    tf.set(token, (tf.get(token) ?? 0) + 1);
  }
  return tf;
}
