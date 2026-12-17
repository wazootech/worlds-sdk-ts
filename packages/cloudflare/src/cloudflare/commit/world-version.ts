import type {
  D1ConnectionDriver,
  D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { SHAPES_GRAPH } from "@/cloudflare/shacl/shapes-graph.ts";

/**
 * WorldCondition is what a commit relies on when its batch runs: that nothing was
 * written since it read this version, or that the world still has no SHACL shapes.
 */
export type WorldCondition = { version: number } | "no shapes";

/** WorldScope names the world; a database of one world has no `worldId`. */
export interface WorldScope {
  worldId?: string;
}

/** A world that was never written has no row, which counts as version 0. */
const CURRENT_VERSION =
  "COALESCE((SELECT version FROM world_versions WHERE world_id = ?), 0)";

/**
 * selectWorldVersion is the current version as a column of another query, so that
 * both come from one moment.
 */
export function selectWorldVersion({ worldId }: WorldScope): D1Statement {
  return { sql: `${CURRENT_VERSION} AS world_version`, args: [worldId ?? ""] };
}

/** buildWorldVersionsTable returns the DDL of the table that counts each world's writes. */
export function buildWorldVersionsTable(): string {
  return "CREATE TABLE IF NOT EXISTS world_versions (world_id TEXT PRIMARY KEY, version INTEGER NOT NULL) WITHOUT ROWID";
}

/** readWorldVersion reads the version. Call it before the reads that a commit relies on. */
export async function readWorldVersion(
  connection: D1ConnectionDriver,
  scope: WorldScope,
): Promise<number> {
  const { sql, args } = selectWorldVersion(scope);
  const { rows } = await connection.execute<{ world_version: number }>({
    sql: `SELECT ${sql}`,
    args,
  });
  return Number(rows[0]!.world_version);
}

/**
 * buildRaiseVersion counts one write. When `condition` no longer holds, it fails,
 * and the rest of its batch with it: the version it then writes is NULL, which the
 * table refuses. SQLite has no other way to stop a batch without a trigger.
 */
export function buildRaiseVersion(
  { worldId }: WorldScope,
  condition?: WorldCondition,
): D1Statement {
  const world = worldId ?? "";
  const [holds, args] =
    condition === undefined
      ? ["TRUE", []]
      : condition === "no shapes"
        ? [
            // Written out, because only then does SQLite use the index of shapes.
            `NOT EXISTS (SELECT 1 FROM quads WHERE g = '${SHAPES_GRAPH}'${worldId ? " AND world_id = ?" : ""})`,
            worldId ? [worldId] : [],
          ]
        : [`${CURRENT_VERSION} = ?`, [world, condition.version]];
  return {
    sql: `INSERT INTO world_versions (world_id, version) VALUES (?, CASE WHEN ${holds} THEN 1 END) ON CONFLICT (world_id) DO UPDATE SET version = version + 1`,
    args: [world, ...args],
  };
}

/**
 * WorldVersionMovedError says that another write got in between batches that
 * were already written, so the work is done again with that write in view.
 */
export class WorldVersionMovedError extends Error {
  public constructor() {
    super("Another write changed this world while it was being written.");
    this.name = "WorldVersionMovedError";
  }
}

/**
 * isVersionConflict is true for the error of a batch that `buildRaiseVersion`
 * stopped, and for a `WorldVersionMovedError`.
 */
export function isVersionConflict(error: unknown): boolean {
  return (
    error instanceof WorldVersionMovedError ||
    (error instanceof Error &&
      error.message.includes(
        "NOT NULL constraint failed: world_versions.version",
      ))
  );
}
