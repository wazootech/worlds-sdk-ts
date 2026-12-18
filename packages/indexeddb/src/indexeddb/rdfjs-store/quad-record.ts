import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";
import { termKey } from "@/indexeddb/term/term-key.ts";

/**
 * quadKey renders the composite row key for a quad: the four position term
 * keys joined by NUL. IndexedDB string keys sort lexicographically, so the
 * primary key uniquely identifies the quad exactly as the sqlite store's
 * composite primary key does — quads that differ only by graph never
 * collide.
 */
export function quadKey(quad: rdfjs.Quad): string {
  return [
    termKey(quad.subject),
    termKey(quad.predicate),
    termKey(quad.object),
    termKey(quad.graph),
  ].join("\u0000");
}

/**
 * splitQuadKey reverses quadKey back into the four position keys, mirroring
 * the sqlite store's removeQuadByKey. Position keys cannot contain the NUL
 * separator (termKey never emits one).
 */
export function splitQuadKey(key: string): [string, string, string, string] {
  const parts = key.split("\u0000");
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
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
