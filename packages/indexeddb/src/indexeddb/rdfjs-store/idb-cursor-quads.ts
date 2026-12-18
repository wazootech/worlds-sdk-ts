import type * as rdfjs from "@rdfjs/types";
import { AsyncQuadStream } from "@wazootech/worlds-sdk/rdfjs";
import {
  fromQuadRow,
  type QuadRow,
} from "@/indexeddb/rdfjs-store/quad-record.ts";
import { sameRdfTerm, termKey } from "@wazootech/sparql-engine/term";

const INDEXES = ["skey", "pkey", "okey", "gkey"] as const;

/** BoundPosition is a quad position a match pattern fixes. */
export interface BoundPosition {
  /** index is the position's IndexedDB index: skey, pkey, okey or gkey. */
  index: (typeof INDEXES)[number];

  /** key is the term key the index is searched for. */
  key: string;

  /** term is the bound term, compared against each decoded quad. */
  term: rdfjs.Term;
}

/** boundPositions lists the positions a match pattern fixes. */
export function boundPositions(
  terms: Array<rdfjs.Term | null | undefined>,
): BoundPosition[] {
  return terms.flatMap((term, position) =>
    term == null
      ? []
      : [{ index: INDEXES[position]!, key: termKey(term), term }],
  );
}

/** matchesAll says whether a quad holds every bound term. */
function matchesAll(quad: rdfjs.Quad, bound: BoundPosition[]): boolean {
  const positions = [quad.subject, quad.predicate, quad.object, quad.graph];
  return bound.every(({ index, term }) =>
    sameRdfTerm(positions[INDEXES.indexOf(index)]!, term),
  );
}

function nextCursor(
  request: IDBRequest<IDBCursorWithValue | null>,
): Promise<IDBCursorWithValue | null> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB cursor request failed"));
  });
}

/**
 * cursorQuads yields the quads of an IndexedDB cursor that hold every bound
 * term, since the cursor scans only one index. onRecord runs on the live
 * cursor before it advances (removeMatches deletes there), unless signal
 * has aborted. The cursor advances in the microtasks after each event, so
 * its transaction stays active.
 */
async function* cursorQuads(
  signal: AbortSignal,
  open: () => Promise<IDBRequest<IDBCursorWithValue | null>>,
  bound: BoundPosition[],
  onRecord?: (cursor: IDBCursorWithValue) => void,
): AsyncGenerator<rdfjs.Quad> {
  const request = await open();
  for (;;) {
    const cursor = await nextCursor(request);
    // A destroyed stream may still be awaiting this record: leave it alone.
    if (cursor === null || signal.aborted) return;
    const quad = fromQuadRow(cursor.value as QuadRow);
    if (matchesAll(quad, bound)) {
      onRecord?.(cursor);
      yield quad;
    }
    cursor.continue();
  }
}

/**
 * cursorQuadStream streams cursorQuads. It never pauses the cursor, since a
 * paused cursor's transaction would commit under it.
 */
export function cursorQuadStream(
  open: () => Promise<IDBRequest<IDBCursorWithValue | null>>,
  bound: BoundPosition[],
  onRecord?: (cursor: IDBCursorWithValue) => void,
): AsyncQuadStream {
  return new AsyncQuadStream(
    (signal) => cursorQuads(signal, open, bound, onRecord),
    { highWaterMark: Infinity },
  );
}
