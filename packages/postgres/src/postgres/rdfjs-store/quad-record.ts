import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";
import { storageKey } from "@/postgres/term/nul-escape.ts";

/**
 * QuadRow is a row of the worlds_quads table: four term-key columns and the
 * SDK's lossless quad record (`toQuadRecord`) as a JSONB `payload`.
 */
export interface QuadRow {
  skey: string;
  pkey: string;
  okey: string;
  gkey: string;
  /** JSONB payload — a parsed object from postgres.js/PGlite, or a string. */
  payload: string | QuadRecord;
}

/** toQuadRow builds the row for a quad, with its payload as JSON text. */
export function toQuadRow(quad: rdfjs.Quad): QuadRow {
  return {
    skey: storageKey(quad.subject),
    pkey: storageKey(quad.predicate),
    okey: storageKey(quad.object),
    gkey: storageKey(quad.graph),
    payload: JSON.stringify(toQuadRecord(quad)),
  };
}

/** fromQuadRow reads the quad back from a row's payload. */
export function fromQuadRow(row: Pick<QuadRow, "payload">): rdfjs.Quad {
  // Drivers differ: postgres.js and PGlite both parse JSONB columns into JS
  // objects by default; string payloads (e.g. batch json_to_recordset
  // round-trips) are parsed here.
  const rec: QuadRecord =
    typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
  return fromQuadRecord(rec);
}
