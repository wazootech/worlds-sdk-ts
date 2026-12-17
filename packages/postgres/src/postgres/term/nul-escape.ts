import type * as rdfjs from "@rdfjs/types";
import { termKey } from "./term-key.ts";

/**
 * PostgreSQL `text` and `jsonb` can't hold U+0000, which an RDF literal may
 * contain (N-Triples and SPARQL write it as `\u0000`). Values that hold it are
 * stored escaped; every other value is stored exactly as it is, so existing
 * rows and ordinary text are unaffected.
 */
const NUL = "\u0000";

/**
 * NUL_KEY_PREFIX starts a stored key whose term key holds U+0000. No term key
 * starts with it (they start `uri:`, `bnode:`, `var:`, `literal:`, `quad:` or
 * are `default`), so an escaped key never equals an unescaped one.
 */
const NUL_KEY_PREFIX = "nul:";

/** NUL_REPLACEMENT stands in for U+0000 where a value is only searched. */
const NUL_REPLACEMENT = "�";

/** hasNul reports whether value holds U+0000. */
export function hasNul(value: string): boolean {
  return value.includes(NUL);
}

/**
 * escapeNul percent-escapes `%` and U+0000, so the result holds no U+0000 and
 * unescapeNul restores the value exactly.
 */
export function escapeNul(value: string): string {
  return value.replaceAll("%", "%25").replaceAll(NUL, "%00");
}

/** unescapeNul reverses escapeNul. */
export function unescapeNul(value: string): string {
  return value.replace(/%(25|00)/g, (_match, code: string) =>
    code === "25" ? "%" : NUL,
  );
}

/**
 * storageKey is the key column value for a term: its termKey, or, when that
 * holds U+0000, the escaped termKey behind NUL_KEY_PREFIX. Two terms get the
 * same storage key exactly when they get the same termKey.
 */
export function storageKey(term: rdfjs.Term): string {
  const key = termKey(term);
  return hasNul(key) ? NUL_KEY_PREFIX + escapeNul(key) : key;
}

/**
 * replaceNul swaps U+0000 for U+FFFD, for search-only text (chunk rows and
 * full-text queries) that is never decoded back into a term.
 */
export function replaceNul(value: string): string {
  return value.replaceAll(NUL, NUL_REPLACEMENT);
}
