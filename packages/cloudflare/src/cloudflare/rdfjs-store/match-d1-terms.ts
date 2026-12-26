import type * as rdfjs from "@rdfjs/types";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildMatchQuadsOfTerms } from "@/cloudflare/quad-store/d1-quad-small-sql.ts";
import type {
  D1QuadPattern,
  QuadRow,
} from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import { D1_READ_BYTES, matchD1StoredPages } from "./match-d1-pages.ts";
import { takeValues } from "./take-values.ts";
import { WholeReadCheck } from "./whole-read-check.ts";
import { wholeQuads } from "./whole-quads.ts";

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
 * A query that stops early has read all quads of the terms before the one it
 * stopped at, so the next query starts there. If all its rows are of that one
 * term, the quads of the term come page by page, as do those of a term with too
 * long a text. Without the world indexes those pages would go through the whole
 * world, for this term and maybe for the next, so then one read of the whole
 * pattern serves all that are left. So it does once the terms turn out to have
 * more quads in other graphs than the pattern has in its own (WholeReadCheck).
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
  // With a subject and an object, the whole pattern has no fewer quads to go through.
  const { subject, object, graph } = pattern;
  const check =
    graph && direct && !subject && !object
      ? new WholeReadCheck({
          connection,
          worldId,
          pattern,
          pageSize: matchPageSize,
        })
      : undefined;
  const pages = (
    { subject, predicate, object, graph }: D1QuadPattern,
    isLarge = false,
  ) =>
    matchD1StoredPages(
      connection,
      matchPageSize,
      worldId,
      subject,
      predicate,
      object,
      graph,
      D1_READ_BYTES,
      isLarge ? 0 : matchPageSize,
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

  /** readWhole reads the pattern once for the values from `next` on. */
  async function* readWhole(
    next: number,
    seen?: Set<string>,
  ): AsyncGenerator<rdfjs.Quad> {
    const left = new Set(values.slice(next));
    for await (const { quad, quadId } of pages(pattern)) {
      if (left.has(textOf(quad[position])) && !seen?.has(quadId)) yield quad;
    }
  }

  for (let next = 0; next < values.length;) {
    const some = takeValues(values, next, limit - 1);
    // Pages alone cost less for a single term, as none of its rows is read twice.
    const paged = some.length === 0 || (values.length === 1 && direct);
    const rows = paged ? [] : await rowsOf(some);
    const isWhole = rows.length < limit;
    const last = rows.reduce((most, row) => Math.max(most, indexOf(row)), 0);
    const done = paged ? 0 : isWhole ? some.length : last;
    const found = rows.filter((row) => row.id !== null && indexOf(row) < done);
    const read = wholeQuads(connection, found, worldId, D1_READ_BYTES);
    for await (const { quad } of read) yield quad;
    next += done;
    if (next === values.length) return;
    const wasted = rows.filter((row) => row.id === null).length;
    if (await check?.isCheaper(wasted)) return yield* readWhole(next);
    const isLarge = !isWhole && rows.every((row) => indexOf(row) === last);
    if (!paged && !isLarge) continue;
    if (!direct) return yield* readWhole(next);
    // A row without a datatype can match two of them: "hi" and "hi"@en.
    const seen = new Set<string>();
    for (const term of byValue.get(values[next]!)!) {
      // To count the quads of other graphs, the pages have to include them. In a
      // database of its own, an index finds a term in its graph.
      const inAll = check && worldId;
      const one = { ...pattern, [position]: term, graph: inAll ? null : graph };
      for await (const { quad, quadId } of pages(one, isLarge)) {
        if (graph && !graph.equals(quad.graph)) {
          if (await check?.isCheaper(1)) return yield* readWhole(next, seen);
        } else {
          if (!seen.has(quadId)) yield quad;
          seen.add(quadId);
        }
      }
    }
    next++;
  }
}

/** indexOf is the index in the query's list of the value that a row was found by. */
const indexOf = (row: QuadRow): number => Number(row["value_index"]);

/** textOf is the text that a term is stored as. */
const textOf = (term: rdfjs.Term): string => fromRdfjsTerm(term).value;
