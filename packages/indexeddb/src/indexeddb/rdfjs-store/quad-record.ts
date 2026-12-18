import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";
import { termKey } from "@wazootech/sparql-engine/term";

/**
 * quadKey renders the composite row key for a quad: the four position term
 * keys joined by NUL, each with U+0000 written as `\0`. The engine's termKey
 * writes a backslash only as `\\` or `\|`, so `\0` is never ambiguous and two
 * quads share a key only when they are the same quad. Keys without U+0000 are
 * unchanged, so rows written before the escape keep their keys.
 */
export function quadKey(quad: rdfjs.Quad): string {
  return [quad.subject, quad.predicate, quad.object, quad.graph]
    .map((term) => termKey(term).replaceAll("\u0000", "\\0"))
    .join("\u0000");
}

/** QuadRow is the row shape stored in the IndexedDB object store. */
export interface QuadRow {
  /** composite primary key — quadKey(quad). */
  key: string;
  /** position keys, indexed for match() access-path selection. */
  skey: string;
  pkey: string;
  okey: string;
  gkey: string;
  /** the SDK's lossless quad record (`toQuadRecord`), as JSON text. */
  payload: string;
}

/** toQuadRow builds the stored row for a quad. */
export function toQuadRow(quad: rdfjs.Quad): QuadRow {
  return {
    key: quadKey(quad),
    skey: termKey(quad.subject),
    pkey: termKey(quad.predicate),
    okey: termKey(quad.object),
    gkey: termKey(quad.graph),
    payload: JSON.stringify(toQuadRecord(quad)),
  };
}

/** fromQuadRow reads the quad back from a stored row. */
export function fromQuadRow(row: QuadRow): rdfjs.Quad {
  return fromQuadRecord(JSON.parse(row.payload) as QuadRecord);
}
