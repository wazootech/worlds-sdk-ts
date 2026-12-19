/**
 * The quads table's `payload` column: the SDK's lossless quad record
 * (`toQuadRecord`), as JSON text. Every durable store writes the same record.
 */
import type * as rdfjs from "@rdfjs/types";
import {
  fromQuadRecord,
  type QuadRecord,
  toQuadRecord,
} from "@wazootech/worlds-sdk/quad-store";

/** quadToPayloadJson serializes a quad for the `payload` column. */
export function quadToPayloadJson(quad: rdfjs.Quad): string {
  return JSON.stringify(toQuadRecord(quad));
}

/** quadFromPayloadJson reads a quad back from the `payload` column. */
export function quadFromPayloadJson(payload: string): rdfjs.Quad {
  return fromQuadRecord(JSON.parse(payload) as QuadRecord);
}

/** quadsFromRows parses stored payloads one at a time, as they are pulled. */
export function* quadsFromRows(
  rows: ReadonlyArray<{ payload: string }>,
): IterableIterator<rdfjs.Quad> {
  for (const row of rows) yield quadFromPayloadJson(row.payload);
}
