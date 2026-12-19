import type * as rdfjs from "@rdfjs/types";
import type { AnySyncSqliteHandle } from "@/sqlite/any-sync-sqlite-handle.ts";
import {
  buildSelectExistingQuadKeys,
  type QuadKey,
  quadKeyFor,
  quadKeyString,
} from "./sqlite-quad-query-builder.ts";

/**
 * DEFAULT_LOOKUP_CHUNK_SIZE is how many quads one presence query asks about.
 * Each binds four parameters, far below SQLite's limit of 32,766.
 */
export const DEFAULT_LOOKUP_CHUNK_SIZE = 800;

/** ExistingKeysQuery is one presence query, as buildSelectExistingQuadKeys builds it. */
export type ExistingKeysQuery = ReturnType<typeof buildSelectExistingQuadKeys>;

/**
 * selectExistingQuadKeys returns the key strings of the `keys` the quads table
 * holds, asking `read` about `chunkSize` keys at a time.
 */
export async function selectExistingQuadKeys(
  keys: readonly QuadKey[],
  chunkSize: number,
  read: (
    query: ExistingKeysQuery,
  ) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>,
): Promise<Set<string>> {
  const existing = new Set<string>();
  for (let at = 0; at < keys.length; at += chunkSize) {
    const chunk = keys.slice(at, at + chunkSize);
    for (const row of await read(buildSelectExistingQuadKeys(chunk))) {
      const key = [row.skey, row.pkey, row.okey, row.gkey].map(String);
      existing.add(quadKeyString(key as QuadKey));
    }
  }
  return existing;
}

/** hasManyQuads says, for each of `quads` in order, whether `db` stores it. */
export async function hasManyQuads(
  db: AnySyncSqliteHandle,
  quads: readonly rdfjs.Quad[],
): Promise<boolean[]> {
  const keys = quads.map(quadKeyFor);
  const existing = await selectExistingQuadKeys(
    keys,
    DEFAULT_LOOKUP_CHUNK_SIZE,
    ({ sql, args }) =>
      db.prepare(sql).all(...args) as Record<string, unknown>[],
  );
  return keys.map((key) => existing.has(quadKeyString(key)));
}
