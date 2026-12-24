import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";

/** BilledConnection adds up the rows D1 bills for and counts the queries. */
export class BilledConnection extends D1ConnectionDriver {
  public rowsRead = 0;
  public queries = 0;

  public constructor(
    private readonly billed: D1DatabaseLike,
    worldIndexed = false,
  ) {
    super(billed);
    this.worldIndexed = worldIndexed;
  }

  public override async execute<Row>({ sql, args }: D1Statement) {
    const bound = this.billed.prepare(sql).bind(...(args as unknown[]));
    const { results, meta } = (await bound.all()) as unknown as {
      results: Row[];
      meta: { rows_read: number };
    };
    this.rowsRead += meta.rows_read;
    this.queries++;
    return { rows: results } as Awaited<
      ReturnType<typeof D1ConnectionDriver.prototype.execute<Row>>
    >;
  }
}
