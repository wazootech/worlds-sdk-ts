import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildCountPage,
  buildCountTermPage,
  type CountPage,
} from "@/cloudflare/quad-store/d1-quad-count-sql.ts";
import { buildCountQuadsUpTo } from "@/cloudflare/quad-store/d1-quad-select-sql.ts";
import type { D1QuadPattern } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";
import type { QuadRowQuery } from "@/cloudflare/quad-store/d1-quad-where-sql.ts";

/** WholeReadCheckOptions says which pattern a lookup is for, and how it reads. */
export interface WholeReadCheckOptions {
  connection: D1ConnectionDriver;
  worldId?: string;
  pattern: D1QuadPattern;
  /** pageSize is how many quads a read of the whole pattern takes at a time. */
  pageSize: number;
}

/** FIRST_PAGES is how many pages of a term the first query counts. Each next one counts twice as many. */
const FIRST_PAGES = 4;

/**
 * SKIPPED_PER_READ is how many quads of other graphs to go through rather than return
 * one more. On local D1, six took as long. Fewer keeps the rows that are billed down.
 */
const SKIPPED_PER_READ = 2;

/** Counts is what one query counted, as d1-quad-count-sql.ts names it. */
interface Counts {
  term_count?: number;
  term_last?: string | null;
  whole_count: number;
  whole_last: string | null;
}

/**
 * WholeReadCheck tells when a lookup by terms should give up and read the whole
 * pattern. No index of a shared database has a term together with its graph, so a
 * lookup goes through what other graphs say about the term too, and that can be far
 * more than the pattern has. This counts the quads of both, but not many more than
 * the cheaper way goes through, and each of them once.
 */
export class WholeReadCheck {
  /** wasted is what the lookup spent for nothing so far, in quads returned. */
  private wasted = 0;
  private next: number;
  /** counted is how many quads of the pattern were counted, up to `last`. */
  private counted = 0;
  private last: string | null = null;

  public constructor(private readonly options: WholeReadCheckOptions) {
    this.next = options.pageSize;
  }

  /** isCheaper adds `wasted` quads of other graphs, and tells whether to give up. */
  public async isCheaper(wasted: number): Promise<boolean> {
    this.wasted += wasted;
    if (this.wasted < this.next) return false;
    this.next = 2 * this.wasted;
    const { connection, worldId, pattern, pageSize } = this.options;
    if (worldId) {
      const whole = this.wholeUpTo(this.wasted + 1);

      await this.count(buildCountPage(whole, worldId));
      return this.counted <= this.wasted;
    }
    // Without a world, each page of the pattern goes through all of its quads.
    const most = Math.floor(Math.sqrt(this.wasted * pageSize));
    const { rows } = await connection.execute<{ count: number }>(
      buildCountQuadsUpTo(pattern, most + 1),
    );
    return Number(rows[0]?.count) <= most;
  }

  /**
   * isCheaperThan tells whether to give up before reading a term with more than a
   * page of quads, where `term` is the pattern with the term. A database of its own
   * finds a term in its graph, so there the term never has more than the pattern.
   */
  public async isCheaperThan(term: D1QuadPattern): Promise<boolean> {
    const { worldId, pageSize } = this.options;
    if (!worldId) return false;
    const pattern = { ...term, graph: null };
    let after: string | null = null;
    for (let limit = FIRST_PAGES * pageSize; ; limit *= 2) {
      const page = { pattern, after, limit };
      const whole = this.wholeUpTo(this.wasted);
      const { term_count, term_last } = await this.count(
        buildCountTermPage(page, whole, SKIPPED_PER_READ, worldId),
      );
      this.wasted += Math.floor(Number(term_count) / SKIPPED_PER_READ);
      if (this.counted < this.wasted) return true;
      if (Number(term_count) < limit) return false;
      after = term_last!;
    }
  }

  /** wholeUpTo is the page of the pattern to count until `count` quads are. */
  private wholeUpTo(count: number): CountPage {
    const { pattern } = this.options;
    return { pattern, after: this.last, limit: count - this.counted };
  }

  private async count(query: QuadRowQuery): Promise<Counts> {
    const { rows } = await this.options.connection.execute<Counts>(query);
    const counts = rows[0]!;
    this.counted += Number(counts.whole_count);
    this.last = counts.whole_last ?? this.last;
    return counts;
  }
}
