import {
  fromQuadRow,
  type QuadRow,
  toQuadRow,
} from "@/indexeddb/rdfjs-store/quad-record.ts";

/**
 * RESERVED matches the payloads whose keys may have changed: those holding
 * `|` or `\`, and those holding U+0000, which JSON writes as `\u0000` and
 * the SDK's quad record writes as an escaped `x` value.
 */
const RESERVED = /[|\\]|"x":/;

/**
 * rekeyQuads moves every quad row whose key changed in DB_VERSION 3 to its
 * current key, inside the upgrade transaction, so a failure leaves the
 * database as it was. Keys changed when the stores took the engine's termKey,
 * which escapes `\` and `|`, and when quadKey began escaping U+0000. Every
 * other row is read but not written. Old rows are deleted as the cursor
 * passes them and new ones written once it ends, since one row's new key can
 * be another row's old key.
 */
export function rekeyQuads(store: IDBObjectStore): void {
  const moved: QuadRow[] = [];
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      for (const row of moved) store.put(row);
      return;
    }
    const row = cursor.value as QuadRow;
    if (RESERVED.test(row.payload)) {
      const next = toQuadRow(fromQuadRow(row));
      if (!sameKeys(row, next)) {
        cursor.delete();
        moved.push(next);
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
