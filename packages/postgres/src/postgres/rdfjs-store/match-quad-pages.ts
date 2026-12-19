import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRow,
  type QuadRow,
} from "@/postgres/rdfjs-store/quad-record.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { storageKey } from "@/postgres/term/nul-escape.ts";

/** QuadPattern is subject, predicate, object and graph; a missing term matches anything. */
export type QuadPattern = readonly (rdfjs.Term | null | undefined)[];

/** MatchWhere is a pattern's WHERE conditions and their bind values. */
export interface MatchWhere {
  where: string[];
  args: string[];
}

/** matchWhere builds the WHERE conditions for a pattern, by exact term key. */
export function matchWhere(pattern: QuadPattern): MatchWhere {
  const where: string[] = [];
  const args: string[] = [];
  ["skey", "pkey", "okey", "gkey"].forEach((column, i) => {
    const term = pattern[i];
    if (term == null) return;
    args.push(storageKey(term));
    where.push(`${column} = $${args.length}`);
  });
  return { where, args };
}

/**
 * matchQuadPages reads the quads matching a pattern a page at a time, by
 * keyset pagination over the key columns, so no quad is skipped or repeated
 * across pages. The cursor's placeholders follow the pattern's.
 */
export async function* matchQuadPages(
  sql: Pick<PostgresSql, "unsafe">,
  table: string,
  pageSize: number,
  pattern: QuadPattern,
): AsyncGenerator<rdfjs.Quad> {
  const { where, args } = matchWhere(pattern);
  const at = (i: number) => `$${args.length + i}`;
  const after = `(skey, pkey, okey, gkey) > (${at(1)}, ${at(2)}, ${at(3)}, ${at(4)})`;
  let cursor: string[] = [];
  for (;;) {
    const conditions = cursor.length ? [...where, after] : where;
    const rows = await sql.unsafe<QuadRow>(
      `SELECT skey, pkey, okey, gkey, payload FROM ${table}` +
        (conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "") +
        ` ORDER BY skey, pkey, okey, gkey LIMIT ${pageSize}`,
      [...args, ...cursor],
    );
    for (const row of rows) yield fromQuadRow(row);
    if (rows.length < pageSize) return;
    const last = rows[rows.length - 1]!;
    cursor = [last.skey, last.pkey, last.okey, last.gkey];
  }
}
