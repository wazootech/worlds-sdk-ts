import { queryWords } from "@wazootech/worlds-sdk/search-index";

/**
 * sanitizeFtsQuery turns user input into a safe FTS5 query: every word from
 * `queryWords` becomes one quoted string, so nothing in the input is read as
 * FTS5 syntax. A word the tokenizer splits, such as "covid 19", matches its
 * parts next to each other.
 *
 * A text matches when it holds any of the words, because a query often has a
 * word the stored text lacks. FTS5 ranks texts with more, and rarer, words first.
 *
 * Returns an empty string when the query contains no searchable tokens
 * (e.g. pure punctuation); callers must treat that as "no keyword match"
 * rather than emitting `MATCH ""` (which crashes FTS5).
 */
export function sanitizeFtsQuery(query: string): string {
  return queryWords(query)
    .map((word) => `"${word}"`)
    .join(" OR ");
}
