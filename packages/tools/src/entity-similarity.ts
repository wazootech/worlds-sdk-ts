import { cosineSimilarity } from "@wazootech/worlds-sdk/search-index";

/**
 * cosineSimilarity is the SDK's: -1 to 1, and it throws on vectors of
 * different lengths instead of comparing only their shared prefix.
 */
export { cosineSimilarity };

/** normalizeName trims, lowercases and collapses whitespace in an entity name. */
export function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}
