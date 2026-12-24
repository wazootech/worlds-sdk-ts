import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildMatchFewQuads,
  buildMatchQuadsPage,
  buildSelectQuadsById,
  type PageEnd,
  pagesByGraph,
} from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import { quadFromD1Row } from "@/cloudflare/d1/d1-quad-row.ts";

/**
 * D1_READ_BYTES is the most bytes of text that one query of a read returns,
 * unless a single quad has more.
 */
export const D1_READ_BYTES = 4_000_000;

/** MAX_IDS is the most rows one query looks up, so that their ids fit in a parameter. */
const MAX_IDS = 1000;

type Row = Record<string, unknown>;

/** StoredQuad is a quad read back from D1 with the id it was stored under. */
export interface StoredQuad {
  /**
   * quadId is the stored `quad_id`. Prefer it to hashing `quad`: a row keeps no
   * text direction, so the quad read back may hash to a different id.
   */
  quadId: string;
  quad: rdfjs.Quad;
}

/**
 * matchD1Pages keyset-pages the quads matching a pattern, in the order of their
 * ids. With the world indexes, a predicate alone comes graph by graph.
 */
export async function* matchD1Pages(
  ...args: Parameters<typeof matchD1StoredPages>
): AsyncGenerator<rdfjs.Quad> {
  for await (const { quad } of matchD1StoredPages(...args)) yield quad;
}

/**
 * matchD1StoredPages is matchD1Pages, yielding each quad with its stored id.
 * `scanLimit` is how many rows an index may take to find a small match.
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
  async function* whole(rows: Row[]): AsyncGenerator<StoredQuad> {
    const large = new LargeRows(connection, rows, worldId, readBytes);
    for (const [index, row] of rows.entries()) {
      const read = row.large_bytes === null ? row : await large.read(index);
      if (read) yield { quadId: String(row.id), quad: quadFromD1Row(read) };
    }
  }

  /** withGraph reads a row again if it came without its text, and so its graph. */
  async function withGraph(row: Row): Promise<Row | undefined> {
    if (row.large_bytes === null) return row;
    const { rows } = await connection.execute<Row>(
      buildSelectQuadsById([String(row.id)], worldId),
    );
    return rows[0];
  }

  const worldIndexed = Boolean(worldId && connection.worldIndexed);
  const { subject: s, predicate: p, object: o } = pattern;
  // A page can read the whole world to find a few quads, so look for a small
  // match first. Not for a predicate or graph alone, which rarely has one, nor
  // for a subject or object alone if the world has an index of it.
  if ((s || o) && !(worldIndexed && [s, p, o].filter(Boolean).length === 1)) {
    // A whole number, as in the SQL: the match is small if it took fewer rows.
    const near = Math.max(1, Math.floor(scanLimit));
    const { rows } = await connection.execute<Row>(
      buildMatchFewQuads(
        pattern,
        { limit: near, maxRowBytes: readBytes / near },
        worldId,
      ),
    );
    if (Number(rows[0]?.scanned) < near) {
      yield* whole(rows.filter((row) => row.id !== null).sort(byId));
      return;
    }
  }

  const byGraph = pagesByGraph(pattern, worldIndexed);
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
    const end = last && (byGraph ? await withGraph(last) : last);
    // The last row was deleted before its graph was read: read the page again.
    if (last && !end) continue;
    yield* whole(rows);
    if (!end) return;
    after = { quadId: String(end.id), graph: String(end.g) };
  }
}

/** byId sorts rows as `ORDER BY quad_id` does. */
function byId(a: Row, b: Row): number {
  return String(a.id) < String(b.id) ? -1 : 1;
}

/**
 * LargeRows reads the rows of a page that came without their text, when the page
 * gets to them: as many at a time as fit in `readBytes`, or one that does not fit
 * on its own.
 */
class LargeRows {
  private readonly loaded = new Map<string, Row>();
  private loadedUntil = 0;

  public constructor(
    private readonly connection: D1ConnectionDriver,
    private readonly page: readonly Row[],
    private readonly worldId: string | undefined,
    private readonly readBytes: number,
  ) {}

  /** read returns the row at `index`, or undefined if it was deleted since. */
  public async read(index: number): Promise<Row | undefined> {
    if (index >= this.loadedUntil) {
      const { rows } = await this.connection.execute<Row>(
        buildSelectQuadsById(this.nextIds(index), this.worldId),
      );
      for (const row of rows) this.loaded.set(String(row.id), row);
    }
    const id = String(this.page[index]!.id);
    const row = this.loaded.get(id);
    this.loaded.delete(id);
    return row;
  }

  /** nextIds takes the large rows from `index` on that fit in one read. */
  private nextIds(index: number): string[] {
    const ids: string[] = [];
    let bytes = 0;
    let next = index;
    for (; next < this.page.length; next++) {
      const row = this.page[next]!;
      if (row.large_bytes === null) continue;
      bytes += Number(row.large_bytes);
      if (ids.length > 0 && bytes > this.readBytes) break;
      if (ids.length === MAX_IDS) break;
      ids.push(String(row.id));
    }
    this.loadedUntil = next;
    return ids;
  }
}
