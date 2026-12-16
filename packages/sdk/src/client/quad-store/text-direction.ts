/** TextDirection is the base direction of an RDF 1.2 directional literal. */
export type TextDirection = "ltr" | "rtl";

/**
 * toTextDirection narrows a stored direction value, returning undefined for
 * anything other than "ltr" or "rtl" (including null and the empty string).
 */
export function toTextDirection(value: unknown): TextDirection | undefined {
  return value === "ltr" || value === "rtl" ? value : undefined;
}
