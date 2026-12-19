import type { SqlBindValue, SqlStatement } from "@/sql-core/sql-statement.ts";
import {
  type CommitScope,
  fromLists,
  groupLists,
  quadIdOf,
} from "./commit-sql-parts.ts";

/**
 * buildHistoryTables returns the DDL of the history tables: the start mark,
 * one row while history is on, and the text of each removed fact, kept in the
 * `quads` table's own `columns` so the store reads it back the way it reads a
 * stored quad. The index finds a commit's records.
 */
export function buildHistoryTables(columns: readonly string[]): string[] {
  return [
    "CREATE TABLE IF NOT EXISTS history_start (id INTEGER PRIMARY KEY CHECK (id = 1), started_at TEXT NOT NULL, from_record INTEGER NOT NULL)",
    `CREATE TABLE IF NOT EXISTS history_removed (quad_id TEXT PRIMARY KEY, ${columns.join(", ")})`,
    "CREATE INDEX IF NOT EXISTS idx_provenance_commit ON provenance(commit_id)",
  ];
}

/** buildStartHistory sets the start mark unless history is on already. Records after `from_record` are since the start. */
export function buildStartHistory(startedAt: string): SqlStatement {
  return {
    sql: "INSERT OR IGNORE INTO history_start (id, started_at, from_record) SELECT 1, ?, COALESCE(MAX(record_id), 0) FROM provenance",
    args: [startedAt],
  };
}

/** buildSelectHistoryStart reads the start mark; no row means history is off. */
export function buildSelectHistoryStart(): SqlStatement {
  return { sql: "SELECT started_at, from_record FROM history_start" };
}

/** buildStopHistory drops the kept text and the start mark. */
export function buildStopHistory(): SqlStatement[] {
  return [
    { sql: "DELETE FROM history_removed" },
    { sql: "DELETE FROM history_start" },
  ];
}

/** buildSelectHistoryRecords lists the records made since the start mark, oldest first. */
export function buildSelectHistoryRecords(fromRecord: number): SqlStatement {
  return {
    sql: "SELECT * FROM provenance WHERE record_id > ? ORDER BY record_id",
    args: [fromRecord],
  };
}

/**
 * buildKeepRemovedQuads copies, while history is on, the stored rows that got
 * a remove record in this commit. It runs after the records and before the
 * first delete, in the same batch.
 */
export function buildKeepRemovedQuads(
  columns: readonly string[],
  scope: CommitScope,
): SqlStatement {
  const id = quadIdOf(scope);
  const values = columns.map((column) => `q.${column}`).join(", ");
  return {
    sql: `INSERT OR REPLACE INTO history_removed (quad_id, ${columns.join(", ")})
      SELECT ${id}, ${values} FROM provenance r JOIN quads q ON ${id} = r.quad_id
      WHERE r.commit_id = ? AND r.type = 'remove' AND EXISTS (SELECT 1 FROM history_start)`,
    args: [scope.commitId ?? null],
  };
}

/** KeptRow is a quad's ID and its text, one value per kept column. */
export type KeptRow = [quadId: string, ...values: SqlBindValue[]];

/**
 * buildKeepLostQuads keeps, while history is on, the text of the quads a
 * failed write lost: an added quad that was stored before gets a remove record
 * from the cleanup, after its row is gone, so its text comes from `rows`. It
 * runs after the cleanup's records.
 */
export function buildKeepLostQuads(
  columns: readonly string[],
  rows: readonly KeptRow[],
  scope: CommitScope,
): SqlStatement[] {
  const item = (i: number) => `json_extract(item.value, '$[${i}]')`;
  const values = columns.map((_, i) => item(i + 1)).join(", ");
  return groupLists(rows).map((lists) => {
    const items = fromLists(lists);
    return {
      sql: `INSERT OR REPLACE INTO history_removed (quad_id, ${columns.join(", ")})
        SELECT ${item(0)}, ${values} FROM ${items.sql}
        WHERE EXISTS (SELECT 1 FROM history_start) AND EXISTS (SELECT 1 FROM provenance r
          WHERE r.commit_id = ? AND r.type = 'remove' AND r.quad_id = ${item(0)})`,
      args: [...items.args, scope.commitId ?? null],
    };
  });
}

/**
 * buildEraseRecords deletes every record of these quads, the links other
 * records have to them, and their kept text. Erasing the newest records would
 * let a later record take an ID from before the start mark, so the mark moves
 * down to the newest record left.
 */
export function buildEraseRecords(quadIds: readonly string[]): SqlStatement[] {
  const ids = {
    sql: "SELECT value FROM json_each(?)",
    args: [JSON.stringify(quadIds)],
  };
  return [
    {
      sql: `DELETE FROM provenance WHERE quad_id IN (${ids.sql})`,
      args: ids.args,
    },
    {
      sql: `UPDATE provenance SET supersedes_quad_id = NULL WHERE supersedes_quad_id IN (${ids.sql})`,
      args: ids.args,
    },
    {
      sql: `DELETE FROM history_removed WHERE quad_id IN (${ids.sql})`,
      args: ids.args,
    },
    {
      sql: "UPDATE history_start SET from_record = MIN(from_record, (SELECT COALESCE(MAX(record_id), 0) FROM provenance))",
    },
  ];
}
