import type { D1QuadPattern } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";

/**
 * GRAPH_LOOK_ROWS is how many index rows the first look into a graph takes. It
 * is small because a caller may only ask whether the graph holds a quad.
 */
const GRAPH_LOOK_ROWS = 100;

/** isBySubjectOrObject says whether a pattern names a subject or an object. */
export function isBySubjectOrObject({
  subject,
  object,
}: D1QuadPattern): boolean {
  return Boolean(subject || object);
}

/**
 * lookLimits lists how many index rows each look for a small match may take. A
 * predicate alone rarely has one, so it gets no look.
 *
 * Without a world, a page finds the graph by its index. With one, it walks the
 * world's rows, so a longer second look is worth its cost.
 */
export function lookLimits(
  pattern: D1QuadPattern,
  scanLimit: number,
  worldId: string | undefined,
): number[] {
  // A whole number, as in the SQL: a look is complete if it took fewer rows.
  const longest = Math.max(1, Math.floor(scanLimit));
  if (isBySubjectOrObject(pattern)) return [longest];
  if (!pattern.graph) return [];
  const first = Math.min(GRAPH_LOOK_ROWS, longest);
  return worldId && first < longest ? [first, longest] : [first];
}
