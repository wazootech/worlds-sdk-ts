import type * as rdfjs from "@rdfjs/types";
import {
  orderedTermQuery,
  type TermBatch,
} from "@/cloudflare/quad-store/ordered-term-query.ts";
import { buildSelectQuadsById } from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import type { QuadRow } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import type { TermsRead } from "./match-d1-terms.ts";
import { D1_READ_BYTES } from "./match-d1-pages.ts";
import { wholeQuads } from "./whole-quads.ts";

/** compareText follows SQLite's binary UTF-8 order, including supplementary characters. */
export function compareText(a: string, b: string): number {
  const left = a[Symbol.iterator]();
  for (const char of b) {
    const next = left.next();
    if (next.done) return -1;
    if (next.value !== char)
      return next.value.codePointAt(0)! - char.codePointAt(0)!;
  }
  return left.next().done ? 0 : 1;
}

/** restoreBoundary loads the keys of an oversized boundary row before
 * emitting the page. Retry the page if that row has since disappeared.
 */
async function restoreBoundary(
  { connection, worldId }: TermsRead,
  row: QuadRow,
) {
  if (row.large_bytes === null) return true;
  const { rows } = await connection.execute<QuadRow>(
    buildSelectQuadsById([String(row.id)], worldId),
  );
  if (!rows[0]) return false;
  Object.assign(row, rows[0], { large_bytes: null });
  return true;
}

/** orderedTermPages yields a page and finishes a split term by range seeks.
 * It returns the number of completed terms so the caller can refill the batch.
 */
export async function* orderedTermPages(
  read: TermsRead,
  batch: TermBatch,
  signal: AbortSignal,
): AsyncGenerator<rdfjs.Quad, number> {
  const { connection, worldId, matchPageSize } = read;
  const { values, column } = batch;
  const limit = Math.max(1, Math.floor(matchPageSize)) + 1;
  const maxRowBytes = D1_READ_BYTES / limit;
  let next = 0;
  let after: QuadRow | undefined;
  while (!signal.aborted) {
    const { rows } = await connection.execute<QuadRow>(
      orderedTermQuery(batch, { limit, maxRowBytes, after }, worldId),
    );
    if (signal.aborted) return 0;
    const extra = rows.length === limit ? rows.pop() : undefined;
    const last = rows.at(-1);
    if (extra && last) {
      if (!(await restoreBoundary(read, last))) continue;
      if (!after && !(await restoreBoundary(read, extra))) continue;
    }
    for await (const { quad } of wholeQuads(
      connection,
      rows,
      worldId,
      D1_READ_BYTES,
    )) {
      if (signal.aborted) return 0;
      yield quad;
    }
    if (!extra || !last) return after ? next + 1 : values.length;
    if (!after) {
      next = values.indexOf(String(extra[column]));
      if (next < 0)
        throw new Error("D1 returned a term outside the requested batch");
      if (last[column] !== extra[column]) return next;
    }
    after = last;
  }
  return 0;
}
