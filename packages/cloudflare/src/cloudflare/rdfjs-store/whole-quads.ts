import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { quadFromD1Row } from "@/cloudflare/d1/d1-quad-row.ts";
import { buildSelectQuadsById } from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import type { QuadRow as Row } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";

/** MAX_IDS is the most rows one query looks up, so that their ids fit in a parameter. */
const MAX_IDS = 1000;

/** StoredQuad is a quad read back from D1 with the id it was stored under. */
export interface StoredQuad {
  /**
   * quadId is the stored `quad_id`. Prefer it to hashing `quad`: a row keeps no
   * text direction, so the quad read back may hash to a different id.
   */
  quadId: string;
  quad: rdfjs.Quad;
}

/** wholeQuads turns the rows of a page into quads, and reads the text of long rows. */
export async function* wholeQuads(
  connection: D1ConnectionDriver,
  rows: readonly Row[],
  worldId: string | undefined,
  readBytes: number,
): AsyncGenerator<StoredQuad> {
  const large = new LargeRows(connection, rows, worldId, readBytes);
  for (const [index, row] of rows.entries()) {
    const read = row.large_bytes === null ? row : await large.read(index);
    if (read) yield { quadId: String(row.id), quad: quadFromD1Row(read) };
  }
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
