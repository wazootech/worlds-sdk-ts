import type { SqlStatement } from "@/sql-core/sql-statement.ts";
import type { Leaving } from "./commit-records-sql.ts";
import {
  asserted,
  type CommitScope,
  fromLists,
  fromStored,
  groupLists,
  insertRecords,
  latestRecord,
  quadIdOf,
} from "./commit-sql-parts.ts";

/**
 * buildUndoRecords makes the records true again after a commit that was too
 * large for one batch failed partway. It has to run before the commit's cleanup,
 * which deletes every added quad, even one that was stored before. `recorded`
 * says that all the commit's records were written; before that, it deleted nothing.
 */
export function buildUndoRecords(
  leaving: Leaving,
  addedIds: readonly string[],
  recorded: boolean,
  scope: CommitScope,
): SqlStatement[] {
  const added = groupLists(addedIds).map(fromLists);
  return [
    ...(leaving === "world" ? [leaving] : groupLists(leaving)).map((lists) =>
      takeBackRemoves(lists, scope),
    ),
    ...added.map((ids) => {
      const insert = insertRecords("remove", "item.value, NULL", scope);
      const lost = wasStored(recorded, scope);
      return {
        sql: `${insert.sql} ${ids.sql} WHERE ${lost.sql}`,
        args: [...insert.args, ...ids.args, ...lost.args],
      };
    }),
    ...added.map((ids) => ({
      sql: `DELETE FROM provenance WHERE type = 'write' AND commit_id = ? AND quad_id IN (SELECT item.value FROM ${ids.sql})${
        scope.worldId ? " AND world_id = ?" : ""
      }`,
      args: [
        scope.commitId ?? null,
        ...ids.args,
        ...(scope.worldId ? [scope.worldId] : []),
      ],
    })),
  ];
}

/** takeBackRemoves deletes the commit's remove records of quads that are still stored. */
function takeBackRemoves(
  lists: readonly string[] | "world",
  scope: CommitScope,
): SqlStatement {
  const stored = fromStored(lists, scope);
  const own = latestRecord(
    {
      sql: "CASE WHEN r.type = 'remove' AND r.commit_id = ? THEN r.record_id END",
      args: [scope.commitId ?? null],
    },
    quadIdOf(scope),
    scope,
  );
  return {
    sql: `DELETE FROM provenance WHERE record_id IN (SELECT ${own.sql} FROM ${stored.sql})`,
    args: [...own.args, ...stored.args],
  };
}

/**
 * wasStored is true for an added quad `item` that another commit wrote, so that
 * the cleanup loses it. A quad from before the world had provenance has no
 * record: it was stored if this commit didn't record a write, or if it still is.
 */
function wasStored(recorded: boolean, scope: CommitScope) {
  const written = latestRecord(
    {
      sql: "r.type = 'write' AND r.commit_id IS NOT ?",
      args: [scope.commitId ?? null],
    },
    "item.value",
    scope,
  );
  const held = asserted(scope);
  return {
    sql: `COALESCE(${written.sql}, ${
      recorded
        ? "TRUE"
        : `EXISTS (SELECT 1 FROM quads q WHERE ${quadIdOf(scope)} = item.value${held.sql})`
    })`,
    args: [...written.args, ...(recorded ? [] : held.args)],
  };
}
