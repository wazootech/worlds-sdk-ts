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
 * MAX_VALUES_BYTES is how much JSON of values one query may get. D1 allows 2 MB for
 * a parameter.
 */
const MAX_VALUES_BYTES = 1_500_000;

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
  if (subjects?.length === 0 || objects?.length === 0) {
    const pattern = { subject: null, predicate, object: null, graph };
    return { position: "subject", terms: [], pattern };
  }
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
 * If one term alone has more, or too long a text, its quads come page by page. Without the world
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

  const rowsOf = async (some: string[]): Promise<QuadRow[]> => {
    const { rows } = await connection.execute<QuadRow>(
      buildMatchQuadsOfTerms(
        { column, values: some },
        pattern,
        { limit, maxRowBytes: D1_READ_BYTES / limit },
        worldId,
        direct,
      ),
    );
    return rows;
  };

  let most = limit - 1;
  for (let next = 0; next < values.length;) {
    const some = takeValues(values, next, most);
    // Pages alone cost less for a single term, as none of its rows is read twice.
    const paged = some.length === 0 || (values.length === 1 && direct);
    const rows = paged ? null : await rowsOf(some);
    if (rows && rows.length < limit) {
      const found = rows.filter((row) => row.id !== null);
      const read = wholeQuads(connection, found, worldId, D1_READ_BYTES);
      for await (const { quad } of read) yield quad;
      next += some.length;
      // As many terms as nearly fill a query, if they have as many quads as these.
      const fitting = (0.9 * some.length * limit) / Math.max(1, rows.length);
      most = Math.min(limit - 1, Math.max(1, Math.floor(fitting)));
    } else if (some.length > 1) {
      most = Math.ceil(some.length / 10);
    } else if (direct) {
      // A row without a datatype can match two of them: "hi" and "hi"@en.
      const seen = new Set<string>();
      for (const term of byValue.get(values[next]!)!) {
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

/**
 * takeValues takes up to `most` values that fit in one query. It takes none if the
 * first is too long for that.
 */
function takeValues(values: string[], from: number, most: number): string[] {
  let bytes = 0;
  let end = from;
  while (end < values.length && end - from < most) {
    bytes += jsonBytes(values[end]!);
    if (bytes > MAX_VALUES_BYTES) break;
    end++;
  }
  return values.slice(from, end);
}

/** jsonBytes is the size of a value in the JSON that a query gets. */
const jsonBytes = (value: string): number =>
  new TextEncoder().encode(JSON.stringify(value)).length + 1;
