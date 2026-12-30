import type * as rdfjs from "@rdfjs/types";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildMatchQuadsOfTerms } from "@/cloudflare/quad-store/d1-quad-small-sql.ts";
import type {
  D1QuadPattern,
  QuadRow,
} from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import { D1_READ_BYTES, matchD1StoredPages } from "./match-d1-pages.ts";
import type { TermsMatch } from "./terms-match.ts";
import { compareText, orderedTermPages } from "./ordered-term-pages.ts";
import { takeValues } from "./take-values.ts";
import { WholeReadCheck } from "./whole-read-check.ts";
import { wholeQuads } from "./whole-quads.ts";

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
 * Unrestricted lookups with a direct index resume within a term in index order.
 * Other lookups resume at the first incomplete term. If all rows are of that
 * term, the quads of the term come page by page, as do those of a term with too
 * long a text. Without the world indexes those pages would go through the whole
 * world, for this term and maybe for the next, so then one read of the whole
 * pattern serves all that are left. So it does once the terms turn out to have
 * far more quads in other graphs than the pattern has in its own (WholeReadCheck).
 */
export async function* matchD1Terms(
  read: TermsRead,
  { position, terms, pattern }: TermsMatch,
  signal: AbortSignal,
): AsyncGenerator<rdfjs.Quad> {
  const { connection, worldId, matchPageSize } = read;
  const column: "s" | "o" = position === "subject" ? "s" : "o";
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
  const ordered = direct && !graph && !subject && !object && values.length > 1;
  if (ordered) values.sort(compareText);
  // Each term adds an expression to the ordered query. Bound the SQL size
  // even when the caller requests more than a thousand rows.
  const batchSize = ordered ? Math.min(1000, limit - 1) : limit - 1;
  const check =
    graph && direct && !subject && !object
      ? new WholeReadCheck({
          connection,
          worldId,
          pattern,
          pageSize: limit - 1,
          signal,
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
    if (signal.aborted) return;
    const left = new Set(values.slice(next));
    for await (const { quad, quadId } of pages(pattern)) {
      if (signal.aborted) return;
      if (left.has(textOf(quad[position])) && !seen?.has(quadId)) yield quad;
    }
  }

  for (let next = 0; next < values.length && !signal.aborted;) {
    const some = takeValues(values, next, batchSize);
    if (ordered && some.length) {
      const batch = {
        column,
        values: some,
        predicate: pattern.predicate?.value,
      } as const;
      next += yield* orderedTermPages(read, batch, signal);
      continue;
    }
    // Pages alone cost less for a single term, as none of its rows is read twice.
    // But they go through all that other graphs of a shared database say about it.
    const paged =
      some.length === 0 ||
      (values.length === 1 && direct && !(check && worldId));
    const rows = paged ? [] : await rowsOf(some);
    if (signal.aborted) return;
    const isWhole = rows.length < limit;
    const last = rows.reduce((most, row) => Math.max(most, indexOf(row)), 0);
    const done = paged ? 0 : isWhole ? some.length : last;
    const found = rows.filter((row) => row.id !== null && indexOf(row) < done);
    const matches = wholeQuads(connection, found, worldId, D1_READ_BYTES);
    for await (const { quad } of matches) yield quad;
    next += done;
    if (next === values.length) return;
    const isLarge = !isWhole && rows.every((row) => indexOf(row) === last);
    const wasted = rows.filter((row) => row.id === null).length;
    if (await check?.isCheaper(wasted)) return yield* readWhole(next);
    if (signal.aborted) return;
    if (!paged && !isLarge) continue;
    if (!direct) return yield* readWhole(next);
    // A row without a datatype can match two of them: "hi" and "hi"@en.
    const seen = new Set<string>();
    for (const term of byValue.get(values[next]!)!) {
      const one = { ...pattern, [position]: term };
      if (await check?.isCheaperThan(one)) return yield* readWhole(next, seen);
      if (signal.aborted) return;
      for await (const { quad, quadId } of pages(one, isLarge)) {
        if (signal.aborted) return;
        if (!seen.has(quadId)) yield quad;
        seen.add(quadId);
      }
    }
    next++;
  }
}

/** indexOf is the index in the query's list of the value that a row was found by. */
const indexOf = (row: QuadRow): number => Number(row["value_index"]);

/** textOf is the text that a term is stored as. */
const textOf = (term: rdfjs.Term): string => fromRdfjsTerm(term).value;
