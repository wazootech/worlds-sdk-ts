import type * as rdfjs from "@rdfjs/types";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildMatchQuadsOfTerms } from "@/cloudflare/quad-store/d1-quad-small-sql.ts";
import type {
  D1QuadPattern,
  QuadRow,
} from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import { D1_READ_BYTES, matchD1StoredPages } from "./match-d1-pages.ts";
import { wholeQuads } from "./whole-quads.ts";

/**
 * MAX_VALUE_LENGTH is how much text one query may name, unless one value has
 * more. A character takes up to 3 bytes, and D1 allows 2 MB for a parameter.
 */
const MAX_VALUE_LENGTH = 600_000;

/** TermsMatch is a pattern with a list of terms at its subject or object. */
export interface TermsMatch {
  position: "subject" | "object";
  terms: readonly rdfjs.Term[];
  /** pattern has the other terms, and null at `position`. */
  pattern: D1QuadPattern;
}

/** MatchAnyTerms are the arguments of D1RdfjsStore.matchAny(). */
export type MatchAnyTerms = [
  subjects: rdfjs.Term[] | null,
  predicate: rdfjs.Term | null,
  objects: rdfjs.Term[] | null,
  graph: rdfjs.Term | null,
];

/** termsMatch makes a TermsMatch of two lists, or null if both have several terms. */
export function termsMatch(
  ...[subjects, predicate, objects, graph]: MatchAnyTerms
): TermsMatch | null {
  const [subject = null, ...moreSubjects] = subjects ?? [];
  const [object = null, ...moreObjects] = objects ?? [];
  if (moreSubjects.length > 0 && moreObjects.length > 0) return null;
  if (subjects && moreObjects.length === 0) {
    const pattern = { subject: null, predicate, object, graph };
    return { position: "subject", terms: subjects, pattern };
  }
  const pattern = { subject, predicate, object: null, graph };
  return objects && { position: "object", terms: objects, pattern };
}

/** TermsRead says where to read, and how many rows one query may look at. */
export interface TermsRead {
  connection: D1ConnectionDriver;
  worldId?: string;
  matchPageSize: number;
}

/**
 * matchD1Terms reads the quads that match a pattern for any of a list of terms,
 * with about one query for each `matchPageSize` quads. It compares the text of
 * the terms and not their type, so it can also give quads of a similar term.
 *
 * A query that finds more rows than it may look at is repeated for fewer terms.
 * If one term alone has more, its quads come page by page. Without the world
 * indexes those pages would go through the whole world, for this term and maybe
 * for the next, so then one read of the whole pattern serves all that are left.
 */
export async function* matchD1Terms(
  { connection, worldId, matchPageSize }: TermsRead,
  { position, terms, pattern }: TermsMatch,
): AsyncGenerator<rdfjs.Quad> {
  const column = position === "subject" ? "s" : "o";
  const byValue = new Map<string, rdfjs.Term[]>();
  for (const term of terms) {
    const value = textOf(term);
    byValue.set(value, [...(byValue.get(value) ?? []), term]);
  }
  const values = [...byValue.keys()];
  const limit = Math.max(1, Math.floor(matchPageSize)) + 1;
  const direct = !worldId || connection.worldIndexed;
  const pages = ({ subject, predicate, object, graph }: D1QuadPattern) =>
    matchD1StoredPages(
      connection,
      matchPageSize,
      worldId,
      subject,
      predicate,
      object,
      graph,
    );

  let most = limit - 1;
  for (let next = 0; next < values.length;) {
    const some = takeValues(values, next, most);
    const { rows } = await connection.execute<QuadRow>(
      buildMatchQuadsOfTerms(
        { column, values: some },
        pattern,
        { limit, maxRowBytes: D1_READ_BYTES / limit },
        worldId,
        direct,
      ),
    );
    if (rows.length < limit) {
      const found = rows.filter((row) => row.id !== null);
      const read = wholeQuads(connection, found, worldId, D1_READ_BYTES);
      for await (const { quad } of read) yield quad;
      next += some.length;
      most = Math.min(limit - 1, most * 2);
    } else if (some.length > 1) {
      most = Math.ceil(some.length / 10);
    } else if (direct) {
      // A row can match two of them, such as a literal with and without direction.
      const seen = new Set<string>();
      for (const term of byValue.get(some[0]!)!) {
        for await (const found of pages({ ...pattern, [position]: term })) {
          if (!seen.has(found.quadId)) yield found.quad;
          seen.add(found.quadId);
        }
      }
      next++;
    } else {
      const left = new Set(values.slice(next));
      for await (const { quad } of pages(pattern)) {
        if (left.has(textOf(quad[position]))) yield quad;
      }
      return;
    }
  }
}

/** textOf is the text that a term is stored as. */
const textOf = (term: rdfjs.Term): string => fromRdfjsTerm(term).value;

/** takeValues takes up to `most` values that fit in one query, and at least one. */
function takeValues(values: string[], from: number, most: number): string[] {
  let length = 0;
  let end = from;
  while (end < values.length && end - from < most) {
    length += values[end]!.length;
    if (end > from && length > MAX_VALUE_LENGTH) break;
    end++;
  }
  return values.slice(from, end);
}
