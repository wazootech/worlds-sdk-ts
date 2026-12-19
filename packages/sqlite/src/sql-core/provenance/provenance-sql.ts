import type {
  ProvenanceListQuery,
  ProvenanceRecordType,
} from "@wazootech/worlds-sdk/quad-store";
import type { SqlStatement } from "@/sql-core/sql-statement.ts";

/**
 * PROVENANCE_IDS_PER_STATEMENT is how many quads one provenance statement
 * carries. Ids travel as one JSON parameter instead of one parameter each, so a
 * commit gains about one statement per 5,000 quads and stays inside D1's
 * 100-parameter, 2 MB-per-value, and batch limits.
 */
export const PROVENANCE_IDS_PER_STATEMENT = 5000;

/** ProvenanceStamp is what every record of one commit shares. */
export interface ProvenanceStamp {
  recordedAt: string;
  writer?: string;
  source?: string;

  /** commitId names the commit; every record of one commit shares it. */
  commitId?: string;
}

/** ProvenanceEntry is one record's quad and, for a correction, the quad it replaced. */
export type ProvenanceEntry = [quadId: string, supersedesQuadId?: string];

/** buildProvenanceTable returns the DDL of the sidecar table and its two lookup indexes. */
export function buildProvenanceTable(worldId?: string): string[] {
  const scope = worldId ? "world_id, " : "";
  return [
    `CREATE TABLE IF NOT EXISTS provenance (record_id INTEGER PRIMARY KEY, quad_id TEXT NOT NULL, type TEXT NOT NULL, recorded_at TEXT NOT NULL, writer TEXT, source TEXT, supersedes_quad_id TEXT, commit_id TEXT${
      worldId ? ", world_id TEXT NOT NULL" : ""
    })`,
    `CREATE INDEX IF NOT EXISTS idx_provenance_quad ON provenance(${scope}quad_id)`,
    `CREATE INDEX IF NOT EXISTS idx_provenance_supersedes ON provenance(${scope}supersedes_quad_id) WHERE supersedes_quad_id IS NOT NULL`,
  ];
}

/** chunkProvenanceIds slices `items` into groups one provenance statement can carry. */
export function chunkProvenanceIds<T>(items: readonly T[]): T[][] {
  const groups: T[][] = [];
  // Stryker disable next-line EqualityOperator: never ends for an empty list, and fills the memory
  for (let i = 0; i < items.length; i += PROVENANCE_IDS_PER_STATEMENT) {
    groups.push(items.slice(i, i + PROVENANCE_IDS_PER_STATEMENT));
  }
  return groups;
}

/** buildInsertProvenance appends one record per entry, in order. */
export function buildInsertProvenance(
  type: ProvenanceRecordType,
  entries: readonly ProvenanceEntry[],
  stamp: ProvenanceStamp,
  worldId?: string,
): SqlStatement[] {
  return chunkProvenanceIds(entries).map((group) => ({
    sql: `INSERT INTO provenance (quad_id, supersedes_quad_id, type, recorded_at, writer, source, commit_id${
      worldId ? ", world_id" : ""
    }) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?, ?, ?, ?, ?${
      worldId ? ", ?" : ""
    } FROM json_each(?) ORDER BY key`,
    args: [
      type,
      stamp.recordedAt,
      stamp.writer ?? null,
      stamp.source ?? null,
      stamp.commitId ?? null,
      ...(worldId ? [worldId] : []),
      JSON.stringify(group),
    ],
  }));
}

/** buildSelectProvenance lists records oldest first, narrowed by quad and type. */
export function buildSelectProvenance(
  query: ProvenanceListQuery,
  worldId?: string,
): SqlStatement {
  const filters = Object.entries({
    world_id: worldId,
    quad_id: query.quadId,
    type: query.type,
  }).filter((entry): entry is [string, string] => entry[1] !== undefined);
  const where = filters.map(([column]) => `${column} = ?`).join(" AND ");
  return {
    sql: `SELECT * FROM provenance${where && ` WHERE ${where}`} ORDER BY record_id`,
    args: filters.map(([, value]) => value),
  };
}

/**
 * buildSelectQuadRecords reads the records of the given quads, oldest first. D1
 * has no table statistics and would read every record in the world, so this and
 * the chain query below fix the join order and the index.
 */
export function buildSelectQuadRecords(
  quadIds: readonly string[],
  worldId?: string,
): SqlStatement {
  return {
    sql: `SELECT p.* FROM json_each(?) ids CROSS JOIN provenance p INDEXED BY idx_provenance_quad ON p.quad_id = ids.value${
      worldId ? " AND p.world_id = ?" : ""
    } ORDER BY p.record_id`,
    args: [JSON.stringify(quadIds), ...(worldId ? [worldId] : [])],
  };
}

/**
 * buildSelectProvenanceChains reads every record of the given quads and of the
 * quads they replaced or were replaced by, transitively. UNION drops repeats, so
 * a value that flips back and forth still terminates.
 */
export function buildSelectProvenanceChains(
  quadIds: readonly string[],
  worldId?: string,
): SqlStatement {
  const scope = worldId ? " AND p.world_id = ?" : "";
  const byQuad = (from: string) =>
    `${from} CROSS JOIN provenance p INDEXED BY idx_provenance_quad ON p.quad_id = ${from}.id${scope}`;
  const byReplaced = (from: string) =>
    `${from} CROSS JOIN provenance p INDEXED BY idx_provenance_supersedes ON p.supersedes_quad_id = ${from}.id AND p.supersedes_quad_id IS NOT NULL${scope}`;
  const ids = JSON.stringify(quadIds);
  const world = worldId ? [worldId] : [];
  return {
    sql: `WITH RECURSIVE
      up(id) AS (SELECT value FROM json_each(?) UNION SELECT p.supersedes_quad_id FROM ${byQuad("up")} WHERE p.supersedes_quad_id IS NOT NULL),
      down(id) AS (SELECT value FROM json_each(?) UNION SELECT p.quad_id FROM ${byReplaced("down")})
      SELECT p.* FROM ${byQuad("up")} UNION SELECT p.* FROM ${byReplaced("down")} ORDER BY record_id`,
    args: [ids, ...world, ids, ...world, ...world, ...world],
  };
}
