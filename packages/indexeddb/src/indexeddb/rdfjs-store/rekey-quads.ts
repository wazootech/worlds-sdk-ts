import {
  fromQuadRow,
  type QuadRow,
  toQuadRow,
} from "@/indexeddb/rdfjs-store/quad-record.ts";

/** RESERVED matches the characters whose keys changed: `|` and `\`. */
const RESERVED = /[|\\]/;

/**
 * rekeyQuads moves every quad row whose key changed in DB_VERSION 3 to its
 * current key, inside the upgrade transaction, so a failure leaves the
 * database as it was. Keys changed when the stores took the engine's termKey,
 * which escapes `\` and `|`, and when quadKey began escaping U+0000. Only a
 * payload holding `|` or `\` can hold such a value (JSON writes U+0000 as
 * `\u0000`), so every other row is read but not written.
 */
export function rekeyQuads(store: IDBObjectStore): void {
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    const row = cursor.value as QuadRow;
    if (RESERVED.test(row.payload)) {
      const next = toQuadRow(fromQuadRow(row));
      if (!sameKeys(row, next)) {
        cursor.delete();
        store.put(next);
      }
    }
    cursor.continue();
  };
}

/** sameKeys reports whether two rows have the same key and position keys. */
function sameKeys(a: QuadRow, b: QuadRow): boolean {
  return (
    a.key === b.key &&
    a.skey === b.skey &&
    a.pkey === b.pkey &&
    a.okey === b.okey &&
    a.gkey === b.gkey
  );
}
