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
}

/**
 * WholeReadCheck tells when a lookup by terms should give up and read the whole
 * pattern. No index has a term together with its graph, so a lookup reads what
 * other graphs say about the term too, and that can be far more than the pattern
 * has. Each time those quads double, this counts the pattern's, up to as many.
 * So the counts and the lookup cost a few times the cheaper way at most.
 */
export class WholeReadCheck {
  private wasted = 0;
  private next: number;

  public constructor(private readonly options: WholeReadCheckOptions) {
    this.next = options.pageSize;
  }

  /** isCheaper adds `wasted` quads of other graphs, and tells whether to give up. */
  public async isCheaper(wasted: number): Promise<boolean> {
    this.wasted += wasted;
    if (this.wasted < this.next) return false;
    this.next = 2 * this.wasted;
    const { connection, worldId, pattern, pageSize } = this.options;
    // Without a world, each page of the pattern goes through all of its quads.
    const most = worldId
      ? this.wasted
      : Math.floor(Math.sqrt(this.wasted * pageSize));
    const { rows } = await connection.execute<{ count: number }>(
      buildCountQuadsUpTo(pattern, most + 1, worldId),
    );
    return Number(rows[0]?.count) <= most;
  }
}
