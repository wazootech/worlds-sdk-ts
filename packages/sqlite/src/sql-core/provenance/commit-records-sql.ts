import type { SqlStatement } from "@/sql-core/sql-statement.ts";
import {
  asserted,
  type CommitScope,
  fromLists,
  fromStored,
  groupLists,
  insertRecords,
  latestRecord,
  packLists,
  quadIdOf,
  DEFAULT_QUADS_TABLE,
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
): SqlStatement[] {
  const insert = insertRecords("remove", `${quadIdOf(scope)}, NULL`, scope);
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
      sql: `${insert.sql} ${stored.sql} AND ${quadIdOf(scope)} NOT IN (SELECT item.value FROM ${kept.sql})`,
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
): SqlStatement[] {
  const old = fromStored(
    leaving === "world" ? leaving : packLists(leaving),
    scope,
  );
  const justRemoved = latestRecord(
    {
      sql: "r.type = 'remove' AND r.commit_id = ?",
      args: [scope.commitId ?? null],
    },
    quadIdOf(scope),
    scope,
  );
  const held = asserted(scope);
  const id = quadIdOf(scope);
  const [subject, predicate, graph] = (
    scope.table ?? DEFAULT_QUADS_TABLE
  ).position.map((column) => `q.${column}`);
  const insert = insertRecords("write", "added.id, replaced.id", scope);
  return groupLists(added).map((lists) => {
    const items = fromLists(lists);
    return {
      sql: `WITH added(id, s, p, g) AS MATERIALIZED (
        SELECT json_extract(item.value, '$[0]'), json_extract(item.value, '$[1]'),
          json_extract(item.value, '$[2]'), json_extract(item.value, '$[3]')
        FROM ${items.sql}
      ), replaced(id, s, p, g) AS MATERIALIZED (
        SELECT MAX(${id}), ${subject}, ${predicate}, ${graph} FROM ${old.sql}
          AND (+${subject}, +${predicate}, +${graph}) IN (SELECT s, p, g FROM added)
          AND ${justRemoved.sql}
        GROUP BY ${subject}, ${predicate}, ${graph}
      ) ${insert.sql} added LEFT JOIN replaced
        ON replaced.s = added.s AND replaced.p = added.p AND replaced.g = added.g
        WHERE NOT EXISTS (SELECT 1 FROM quads q WHERE ${id} = added.id${held.sql})`,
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
