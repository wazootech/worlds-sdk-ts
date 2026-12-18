import type { ProvenanceRecordType } from "@wazootech/worlds-sdk/quad-store";
import type { SqlBindValue } from "@/sql-core/sql-statement.ts";
import type { ProvenanceStamp } from "./provenance-sql.ts";

/**
 * MAX_LIST_LENGTH caps one JSON list, in characters. D1 refuses a value over
 * 2 MB, and a character takes at most 3 bytes.
 */
export const MAX_LIST_LENGTH = 500_000;

/** LISTS_PER_STATEMENT keeps a statement inside D1's 100 parameters and a batch's byte budget. */
const LISTS_PER_STATEMENT = 16;

/**
 * QuadsTableShape names the columns of the `quads` table the provenance SQL
 * reads. The default is D1's: `quad_id`, and `s`, `p`, `g`.
 */
export interface QuadsTableShape {
  /** id is the column holding each quad's content hash (its `q2.` ID). */
  id: string;

  /** position names the subject, predicate and graph columns; a correction keeps all three. */
  position: readonly [string, string, string];
}

/** DEFAULT_QUADS_TABLE is the shape of D1's `quads` table, the default. */
export const DEFAULT_QUADS_TABLE: QuadsTableShape = {
  id: "quad_id",
  position: ["s", "p", "g"],
};

/** CommitScope is what every statement of one commit shares. */
export interface CommitScope extends ProvenanceStamp {
  worldId?: string;

  /** inferenceEnabled skips inferred rows: only assertions have provenance. */
  inferenceEnabled?: boolean;

  /** table is the shape of the `quads` table (default DEFAULT_QUADS_TABLE). */
  table?: QuadsTableShape;
}

/** quadIdOf names the ID column of the quads `q`. */
export function quadIdOf(scope: CommitScope): string {
  return `q.${(scope.table ?? DEFAULT_QUADS_TABLE).id}`;
}

/** Sql is part of a statement, with the parameters it names. */
export interface Sql {
  sql: string;
  args: SqlBindValue[];
}

/** packLists splits items over as many JSON lists as D1's value size needs, and at least one. */
export function packLists(items: readonly unknown[]): string[] {
  const lists: string[] = [];
  let list = "";
  for (const item of items) {
    const json = JSON.stringify(item);
    if (list && list.length + json.length > MAX_LIST_LENGTH) {
      lists.push(`[${list}]`);
      list = "";
    }
    list += list ? `,${json}` : json;
  }
  return [...lists, `[${list}]`];
}

/** groupLists splits items over statements; no items need no statement. */
export function groupLists(items: readonly unknown[]): string[][] {
  if (items.length === 0) return [];
  const lists = packLists(items);
  const groups: string[][] = [];
  for (let i = 0; i < lists.length; i += LISTS_PER_STATEMENT) {
    groups.push(lists.slice(i, i + LISTS_PER_STATEMENT));
  }
  return groups;
}

/** fromLists reads the items of several lists as rows of `item`. */
export function fromLists(lists: readonly string[]): Sql {
  const values = lists.map(() => "(?)").join(", ");
  return {
    sql: `(VALUES ${values}) lists CROSS JOIN json_each(lists.column1) item`,
    args: [...lists],
  };
}

/**
 * RECORDED_AT is a commit's time as its records store it: the time it was
 * planned, or the newest record's if that is later. A commit can be planned,
 * then wait on chunking while a later one writes; this keeps the records'
 * times in the order they were written, which past states rely on.
 */
const RECORDED_AT =
  "MAX(?, COALESCE((SELECT recorded_at FROM provenance ORDER BY record_id DESC LIMIT 1), ''))";

/** insertRecords starts an INSERT of one record per row, with these values for its quad and the one it replaced. */
export function insertRecords(
  type: ProvenanceRecordType,
  values: string,
  scope: CommitScope,
): Sql {
  const { worldId, recordedAt, writer, source, commitId } = scope;
  return {
    sql: `INSERT INTO provenance (quad_id, supersedes_quad_id, type, recorded_at, writer, source, commit_id${
      worldId ? ", world_id" : ""
    }) SELECT ${values}, '${type}', ${RECORDED_AT}, ?, ?, ?${worldId ? ", ?" : ""} FROM`,
    args: [
      recordedAt,
      writer ?? null,
      source ?? null,
      commitId ?? null,
      ...(worldId ? [worldId] : []),
    ],
  };
}

/** latestRecord reads a value from the newest record `r` of a quad; it is NULL if there is none. */
export function latestRecord(
  value: Sql,
  quadId: string,
  { worldId }: CommitScope,
): Sql {
  return {
    sql: `(SELECT ${value.sql} FROM provenance r WHERE r.quad_id = ${quadId}${
      worldId ? " AND r.world_id = ?" : ""
    } ORDER BY r.record_id DESC LIMIT 1)`,
    args: [...value.args, ...(worldId ? [worldId] : [])],
  };
}

/** asserted limits the quads `q` to the world's asserted ones; it names `derived` only when inference guarantees the column. */
export function asserted({ worldId, inferenceEnabled }: CommitScope): Sql {
  return {
    sql: `${worldId ? " AND q.world_id = ?" : ""}${
      inferenceEnabled ? " AND q.derived = 0" : ""
    }`,
    args: worldId ? [worldId] : [],
  };
}

/** fromStored reads, as rows of `q`, the listed quads that the world holds at that moment, or all of them. */
export function fromStored(
  lists: readonly string[] | "world",
  scope: CommitScope,
): Sql {
  const held = asserted(scope);
  if (lists === "world") {
    // A quad the ID scheme cannot address has no ID and gets no record.
    return {
      sql: `quads q WHERE ${quadIdOf(scope)} IS NOT NULL${held.sql}`,
      args: held.args,
    };
  }
  const ids = fromLists(lists);
  return {
    sql: `${ids.sql} CROSS JOIN quads q WHERE ${quadIdOf(scope)} = item.value${held.sql}`,
    args: [...ids.args, ...held.args],
  };
}
