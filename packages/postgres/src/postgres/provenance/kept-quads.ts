import type * as rdfjs from "@rdfjs/types";
import { hashQuad, toQuadRecord } from "@wazootech/worlds-sdk/quad-store";
import {
  fromQuadRow,
  type QuadRow,
} from "@/postgres/rdfjs-store/quad-record.ts";
import type { Tx } from "./provenance-tables.ts";

/** readAllQuads reads every quad of a quads table. */
export async function readAllQuads(
  tx: Tx,
  quadsTable: string,
): Promise<rdfjs.Quad[]> {
  const rows = await tx.unsafe<QuadRow>(`SELECT payload FROM ${quadsTable}`);
  return rows.map((row) => fromQuadRow(row));
}

/** keepRemoved stores the text of removed facts, by quad ID. */
export async function keepRemoved(
  tx: Tx,
  removedTable: string,
  quads: readonly rdfjs.Quad[],
): Promise<void> {
  if (quads.length === 0) return;
  const rows = quads.map((quad) => ({
    quad_id: hashQuad(quad),
    payload: toQuadRecord(quad),
  }));
  await tx.unsafe(
    `INSERT INTO ${removedTable} (quad_id, payload)` +
      " SELECT * FROM json_to_recordset($1::text::json) AS x(quad_id TEXT, payload JSONB)" +
      " ON CONFLICT (quad_id) DO NOTHING",
    [JSON.stringify(rows)],
  );
}

/** readRemoved reads the kept text of every removed fact, by quad ID. */
export async function readRemoved(
  tx: Tx,
  removedTable: string,
): Promise<Map<string, rdfjs.Quad>> {
  const rows = await tx.unsafe<QuadRow & { quad_id: string }>(
    `SELECT quad_id, payload FROM ${removedTable}`,
  );
  return new Map(rows.map((row) => [row.quad_id, fromQuadRow(row)]));
}
