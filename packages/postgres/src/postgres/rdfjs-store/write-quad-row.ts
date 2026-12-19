import type * as rdfjs from "@rdfjs/types";
import { toQuadRow } from "@/postgres/rdfjs-store/quad-record.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/**
 * writeQuadRow inserts (or, with `remove`, deletes) one quad's row by its term
 * keys, outside the commit path. It is for quads the q2 ID scheme cannot
 * address, such as one with a triple term as its subject: the commit path
 * hashes every quad, and the SDK gives such quads no provenance or chunks.
 */
export async function writeQuadRow(
  sql: Pick<PostgresSql, "unsafe">,
  table: string,
  quad: rdfjs.Quad,
  remove: boolean,
): Promise<void> {
  const row = toQuadRow(quad);
  const keys = [row.skey, row.pkey, row.okey, row.gkey];
  if (remove) {
    await sql.unsafe(
      `DELETE FROM ${table} WHERE skey = $1 AND pkey = $2 AND okey = $3 AND gkey = $4`,
      keys,
    );
    return;
  }
  await sql.unsafe(
    `INSERT INTO ${table} (skey, pkey, okey, gkey, payload)` +
      " VALUES ($1, $2, $3, $4, $5::text::jsonb) ON CONFLICT (skey, pkey, okey, gkey)" +
      " DO UPDATE SET payload = EXCLUDED.payload",
    [...keys, row.payload],
  );
}
