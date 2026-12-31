import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildCountQuadsUpTo } from "@/cloudflare/quad-store/d1-quad-select-sql.ts";
import type { D1QuadPattern } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";

/** WholeReadCheckOptions says which pattern a lookup is for, and how it reads. */
export interface WholeReadCheckOptions {
  connection: D1ConnectionDriver;
  worldId?: string;
  pattern: D1QuadPattern;
  /** pageSize is how many quads a read of the whole pattern takes at a time. */
  pageSize: number;
  /** signal stops further counts when a stream is destroyed. */
  signal?: AbortSignal;
}

/** QUERY_ROWS is how many rows a query goes through in the time that one more query takes, on local D1. */
export const QUERY_ROWS = 5000;

/** FIRST_PAGES is how many pages of the pattern the first count goes through. Each next one goes through GROWTH times as many. */
const FIRST_PAGES = 4;
const GROWTH = 4;

/**
 * WholeReadCheck tells when a lookup by terms should give up and read the whole
 * pattern. No index of a shared database has a term together with its graph, so a
 * lookup goes through what other graphs say about the term too, and that can be far
 * more than the pattern has.
 *
 * It compares the cost of both, where a query costs as much as QUERY_ROWS rows. The
 * unit is a quad that a page returns: its row, and its part of the page's query.
 */
export class WholeReadCheck {
  /** wasted is what the lookup spent on quads of other graphs. */
  private wasted = 0;
  /** counted is how many quads the pattern has, or how many it has at least. */
  private counted = 0;
  private isAll = false;
  /** skippedPerQuad is how many quads a query can skip for the cost of returning one. */
  private readonly skippedPerQuad: number;

  public constructor(private readonly options: WholeReadCheckOptions) {
    this.skippedPerQuad = 1 + QUERY_ROWS / options.pageSize;
  }

  /** isCheaper adds `wasted` quads that a page returned for nothing, and tells whether to give up. */
  public async isCheaper(wasted: number): Promise<boolean> {
    this.wasted += wasted;
    if (this.wasted < this.options.pageSize) return false;
    while (!this.isAll && this.wholeCost() <= this.wasted)
      await this.countMore();
    return this.wholeCost() <= this.wasted;
  }

  /**
   * isCheaperThan tells whether to give up before reading a term with more than a
   * page of quads, where `term` is the pattern with the term. A database of its own
   * finds a term in its graph, so there the term never has more than the pattern.
   */
  public async isCheaperThan(term: D1QuadPattern): Promise<boolean> {
    const { worldId, pageSize } = this.options;
    if (!worldId) return false;
    if (this.counted === 0) await this.countMore();
    while (!this.isAll || this.counted > pageSize) {
      const left = this.counted - this.wasted;
      const most = Math.max(0, Math.floor(left * this.skippedPerQuad));
      const count = await this.count({ ...term, graph: null }, most);
      if (count < most) {
        // The term takes a query to count it, and one to read it.
        this.wasted += (count + 2 * QUERY_ROWS) / this.skippedPerQuad;
        return false;
      }
      if (this.isAll) return true;
      await this.countMore();
    }
    return true;
  }

  /** wholeCost is what a read of the pattern costs, or what it costs at least. */
  private wholeCost(): number {
    const { worldId, pageSize } = this.options;
    // Without a world, each page of the pattern goes through all of its quads.
    const pages = worldId ? 1 : Math.max(1, this.counted / pageSize);
    return this.counted * pages;
  }

  private async countMore(): Promise<void> {
    const { pattern, pageSize } = this.options;
    const most = Math.max(FIRST_PAGES * pageSize, GROWTH * this.counted);
    this.counted = await this.count(pattern, most);
    this.isAll = this.counted < most;
  }

  private async count(pattern: D1QuadPattern, most: number): Promise<number> {
    this.options.signal?.throwIfAborted();
    if (most === 0) return 0;
    const { connection, worldId } = this.options;
    const { rows } = await connection.execute<{ count: number }>(
      buildCountQuadsUpTo(pattern, most, worldId),
    );
    return Number(rows[0]?.count);
  }
}
