import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  asserted,
  type CommitScope,
  fromLists,
  fromStored,
  groupLists,
  insertRecords,
  latestRecord,
  packLists,
} from "./commit-sql-parts.ts";

/** Leaving is what a commit takes out: these quads, or with "world" every quad it does not write back. */
export type Leaving = readonly string[] | "world";

/** AddedQuad is a quad a commit inserts, with its position if the commit may replace a value there. */
export type AddedQuad = [id: string, s?: string, p?: string, g?: string];

/** buildRemoveRecords records the stored quads a commit takes out. It has to run before anything is deleted. */
export function buildRemoveRecords(
  leaving: Leaving,
  addedIds: readonly string[],
  scope: CommitScope,
): D1Statement[] {
  const insert = insertRecords("remove", "q.quad_id, NULL", scope);
  if (leaving !== "world") {
    return groupLists(leaving).map((lists) => {
      const stored = fromStored(lists, scope);
      return {
        sql: `${insert.sql} ${stored.sql}`,
        args: [...insert.args, ...stored.args],
      };
    });
  }
  const stored = fromStored("world", scope);
  const kept = fromLists(packLists(addedIds));
  return [
    {
      sql: `${insert.sql} ${stored.sql} AND q.quad_id NOT IN (SELECT item.value FROM ${kept.sql})`,
      args: [...insert.args, ...stored.args, ...kept.args],
    },
  ];
}

/**
 * buildWriteRecords records the added quads that the world does not hold yet,
 * each linked to the quad it replaces: one at the same position that has just
 * got this commit's remove record. It has to run between those and the first
 * delete. The `+` keeps SQLite off the index by subject, which worlds share.
 */
export function buildWriteRecords(
  added: readonly AddedQuad[],
  leaving: Leaving,
  scope: CommitScope,
): D1Statement[] {
  const old = fromStored(
    leaving === "world" ? leaving : packLists(leaving),
    scope,
  );
  const justRemoved = latestRecord(
    {
      sql: "r.type = 'remove' AND r.recorded_at = ?",
      args: [scope.recordedAt],
    },
    "q.quad_id",
    scope,
  );
  const held = asserted(scope);
  const insert = insertRecords("write", "added.id, replaced.id", scope);
  return groupLists(added).map((lists) => {
    const items = fromLists(lists);
    return {
      sql: `WITH added(id, s, p, g) AS MATERIALIZED (
        SELECT json_extract(item.value, '$[0]'), json_extract(item.value, '$[1]'),
          json_extract(item.value, '$[2]'), json_extract(item.value, '$[3]')
        FROM ${items.sql}
      ), replaced(id, s, p, g) AS MATERIALIZED (
        SELECT MAX(q.quad_id), q.s, q.p, q.g FROM ${old.sql}
          AND (+q.s, +q.p, +q.g) IN (SELECT s, p, g FROM added)
          AND ${justRemoved.sql}
        GROUP BY q.s, q.p, q.g
      ) ${insert.sql} added LEFT JOIN replaced
        ON replaced.s = added.s AND replaced.p = added.p AND replaced.g = added.g
        WHERE NOT EXISTS (SELECT 1 FROM quads q WHERE q.quad_id = added.id${held.sql})`,
      args: [
        ...items.args,
        ...old.args,
        ...justRemoved.args,
        ...insert.args,
        ...held.args,
      ],
    };
  });
}
