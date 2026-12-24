import type * as rdfjs from "@rdfjs/types";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildMatchQuadsPage } from "@/cloudflare/quad-store/d1-quad-page-sql.ts";

/** BilledConnection adds up the rows D1 bills for and counts the queries. */
export class BilledConnection extends D1ConnectionDriver {
  public rowsRead = 0;
  public queries = 0;

  public constructor(private readonly billed: D1DatabaseLike) {
    super(billed);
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

/** Pattern is a subject, predicate, object and graph; null matches any term. */
export type Pattern = (rdfjs.Term | null)[];

/** pagingCost is what reading the pattern page by page in id order costs. */
export async function pagingCost(
  database: D1DatabaseLike,
  worldId: string | undefined,
  [s, p, o, g]: Pattern,
  pageSize: number,
): Promise<number> {
  const connection = new BilledConnection(database);
  const pattern = { subject: s!, predicate: p!, object: o!, graph: g! };
  let afterQuadId: string | undefined;
  for (;;) {
    const page = { afterQuadId, limit: pageSize, maxRowBytes: 10_000 };
    const { rows } = await connection.execute<{ id: string }>(
      buildMatchQuadsPage(pattern, page, worldId),
    );
    if (rows.length < pageSize) return connection.rowsRead;
    afterQuadId = rows[rows.length - 1]!.id;
  }
}
