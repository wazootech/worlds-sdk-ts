import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildMatchFewQuads,
  buildMatchQuadsPage,
  buildSelectQuadsById,
} from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import { quadFromD1Row } from "@/cloudflare/d1/d1-quad-row.ts";
import { isBySubjectOrObject, lookLimits } from "./look-limits.ts";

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

/** matchD1Pages reads the quads matching a pattern, each once, in no set order. */
export async function* matchD1Pages(
  ...args: Parameters<typeof matchD1StoredPages>
): AsyncGenerator<rdfjs.Quad> {
  for await (const { quad } of matchD1StoredPages(...args)) yield quad;
}

/**
 * matchD1StoredPages is matchD1Pages, yielding each quad with its stored id.
 * `scanLimit` is how many rows an index may take to find a small match.
 *
 * A quad stored during the whole read is always yielded. One added or deleted
 * meanwhile may be missing, and none is yielded twice.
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
  // What the looks yielded without finding everything, for the pages to skip.
  const yielded = new Set<string>();
  async function* whole(found: Row[]): AsyncGenerator<StoredQuad> {
    const rows = found.filter((row) => !yielded.has(String(row.id)));
    const large = new LargeRows(connection, rows, worldId, readBytes);
    for (const [index, row] of rows.entries()) {
      const read = row.large_bytes === null ? row : await large.read(index);
      if (read) yield { quadId: String(row.id), quad: quadFromD1Row(read) };
    }
  }

  // Paging in id order can read the whole world, so look for a small match first.
  for (const look of lookLimits(pattern, scanLimit, worldId)) {
    const { rows } = await connection.execute<Row>(
      buildMatchFewQuads(
        pattern,
        { limit: look, maxRowBytes: readBytes / look },
        worldId,
      ),
    );
    const found = rows.filter((row) => row.id !== null).sort(byId);
    const complete = Number(rows[0]?.scanned) < look;
    if (complete || !isBySubjectOrObject(pattern)) {
      // Yield what a look into a large graph found: the caller may stop there.
      for await (const stored of whole(found)) {
        if (!complete) yielded.add(stored.quadId);
        yield stored;
      }
    }
    if (complete) return;
  }

  let afterQuadId: string | undefined;
  for (;;) {
    const { rows } = await connection.execute<Row>(
      buildMatchQuadsPage(
        pattern,
        { afterQuadId, limit, maxRowBytes: readBytes / limit },
        worldId,
      ),
    );
    yield* whole(rows);
    if (rows.length < limit) return;
    afterQuadId = String(rows[rows.length - 1]!.id);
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
