import type * as rdfjs from "@rdfjs/types";

/** LiteralDirection is the base direction of an RDF 1.2 directional language-tagged literal. */
export type LiteralDirection = "ltr" | "rtl";

/**
 * literalDirection returns the base direction of a directional literal, or
 * null for any other term. The shared `fromRdfjsTerm` helper drops it
 * (worlds-sdk-ts#332), so the adapter reads it from the RDF/JS term.
 */
export function literalDirection(term: rdfjs.Term): LiteralDirection | null {
  if (term.termType !== "Literal") return null;
  return parseLiteralDirection(term.direction);
}

/**
 * parseLiteralDirection narrows a stored `o_dir` value to a LiteralDirection;
 * anything else (NULL in rows written before the column existed) is null.
 */
export function parseLiteralDirection(value: unknown): LiteralDirection | null {
  return value === "ltr" || value === "rtl" ? value : null;
}
