import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildMatchQuadsPage,
  buildSelectQuadsById,
  type PageEnd,
  pageOrder,
} from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import type { QuadRow as Row } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import { readSmallMatch } from "./read-small-match.ts";
import { type StoredQuad, wholeQuads } from "./whole-quads.ts";

/**
 * D1_READ_BYTES is the most bytes of text that one query of a read returns,
 * unless a single quad has more.
 */
export const D1_READ_BYTES = 4_000_000;

export type { StoredQuad } from "./whole-quads.ts";

/**
 * matchD1Pages keyset-pages the quads matching a pattern, in the order of their
 * ids. With the world indexes, a predicate alone comes graph by graph, and a
 * subject or object without a predicate comes predicate by predicate.
 */
export async function* matchD1Pages(
  ...args: Parameters<typeof matchD1StoredPages>
): AsyncGenerator<rdfjs.Quad> {
  for await (const { quad } of matchD1StoredPages(...args)) yield quad;
}

/**
 * matchD1StoredPages is matchD1Pages, yielding each quad with its stored id.
 * `scanLimit` is how many rows an index may take to find a small match, or 0 if
 * the match is known to be larger.
 */
export async function* matchD1StoredPages(
  connection: D1ConnectionDriver,
  matchPageSize: number,
  worldId: string | undefined,
  subject?: rdfjs.Term | null,
  predicate?: rdfjs.Term | null,
  object?: rdfjs.Term | null,
  graph?: rdfjs.Term | null,
  readBytes: number = D1_READ_BYTES,
  scanLimit: number = matchPageSize,
): AsyncGenerator<StoredQuad> {
  const pattern = {
    subject: subject ?? null,
    predicate: predicate ?? null,
    object: object ?? null,
    graph: graph ?? null,
  };
  const limit = Math.max(1, Math.floor(matchPageSize));
  const whole = (rows: Row[]) =>
    wholeQuads(connection, rows, worldId, readBytes);

  /** withText reads a row again if it came without its text. */
  async function withText(row: Row): Promise<Row | undefined> {
    if (row.large_bytes === null) return row;
    const { rows } = await connection.execute<Row>(
      buildSelectQuadsById([String(row.id)], worldId),
    );
    return rows[0];
  }

  const worldIndexed = Boolean(worldId && connection.worldIndexed);
  const small =
    scanLimit > 0 &&
    (await readSmallMatch({
      connection,
      worldId,
      pattern,
      scanLimit,
      readBytes,
    }));
  if (small) {
    yield* whole(small);
    return;
  }

  const order = pageOrder(pattern, worldIndexed);
  let after: PageEnd | undefined;
  for (;;) {
    const { rows } = await connection.execute<Row>(
      buildMatchQuadsPage(
        pattern,
        { after, limit, maxRowBytes: readBytes / limit, worldIndexed },
        worldId,
      ),
    );
    const last = rows.length < limit ? undefined : rows[rows.length - 1]!;
    const end = last && (order ? await withText(last) : last);
    // The last row was deleted before that: read the page again.
    if (last && !end) continue;
    yield* whole(rows);
    if (!end) return;
    after = { quadId: String(end.id), term: order && String(end[order]) };
  }
}
