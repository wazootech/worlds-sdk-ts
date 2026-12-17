import type * as rdfjs from "@rdfjs/types";
import type { QuadRow } from "@/postgres/rdfjs-store/quad-record.ts";
import { storageKey } from "@/postgres/term/nul-escape.ts";

/** QuadKeyTuple is a row's four key columns, in column order. */
export type QuadKeyTuple = [string, string, string, string];

/**
 * quadKey renders the composite row key for a quad: its four storage keys as
 * a JSON array, used for delete-by-key and transaction netting. JSON, not a
 * separator character, so splitQuadKey gets back exactly the four keys
 * whatever characters a term holds.
 */
export function quadKey(quad: rdfjs.Quad): string {
  return JSON.stringify([
    storageKey(quad.subject),
    storageKey(quad.predicate),
    storageKey(quad.object),
    storageKey(quad.graph),
  ]);
}

/** rowQuadKey renders quadKey from a row's key columns. */
export function rowQuadKey(
  row: Pick<QuadRow, "skey" | "pkey" | "okey" | "gkey">,
): string {
  return JSON.stringify([row.skey, row.pkey, row.okey, row.gkey]);
}

/** splitQuadKey reverses quadKey back into the four key columns. */
export function splitQuadKey(key: string): QuadKeyTuple {
  return JSON.parse(key) as QuadKeyTuple;
}
