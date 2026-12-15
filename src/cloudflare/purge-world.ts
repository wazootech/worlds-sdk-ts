import { buildWipeAllGraphDataStatements } from "@/cloudflare/quad-store/d1-quad-delete-sql.ts";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { VectorSearchIndex } from "@/cloudflare/search-index/vector-search/mod.ts";
import {
  deleteVectorIds,
  listWorldVectorIds,
} from "@/cloudflare/search-index/vector-search/world-vector-ids.ts";

/**
 * PurgeWorldOptions configures purgeWorld.
 */
export interface PurgeWorldOptions {
  /** connection is the D1 connection driver the SDK uses. */
  connection: D1ConnectionDriver;

  /** worldId is the world being deleted. Required and validated: a purge is
   * irreversible, so it must never run unscoped across a shared database. */
  worldId: string;

  /** vectorSearch is the optional outside-D1 vector index bound to this
   * world; when present its vectors for this world are deleted too. */
  vectorSearch?: VectorSearchIndex;
}

/**
 * PurgeWorldResult reports what purgeWorld removed.
 */
export interface PurgeWorldResult {
  /** vectorsPurged is true when the vector index reported a successful purge. */
  vectorsPurged: boolean;

  /** vectorsSkipped is true when no vectorSearch was configured, so no
   * vectors existed (or were reachable) for this purge. */
  vectorsSkipped: boolean;
}

/**
 * purgeWorld deletes every derived copy of a world's data: the `quads` rows
 * (asserted and inference-derived alike), the `chunks` rows (whose AFTER
 * DELETE trigger maintains `chunks_fts`), its `provenance` records, the count of
 * its writes, and — when a vectorSearch is configured — every vector the index
 * holds for the world (worlds-cloudflare#71 item 6).
 *
 * The D1 statements run as one atomic batch, so the store is either fully
 * purged or untouched. The vector purge runs after the D1 batch commits:
 * if it throws, the D1 side is already gone and the error says so, so the
 * caller can retry just the vector half rather than re-running the wipe.
 */
export async function purgeWorld(
  options: PurgeWorldOptions,
): Promise<PurgeWorldResult> {
  const { worldId } = options;
  if (typeof worldId !== "string" || worldId.length === 0) {
    throw new Error(
      "purgeWorld: worldId must be a non-empty string; refusing to run an unscoped purge across every world in the database",
    );
  }

  // Only databases where some world opted in to provenance have its table, and only
  // those opened since 0.15.11 have world_versions.
  const { rows } = await options.connection.execute<{ name: string }>({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('provenance', 'world_versions')",
  });
  // Vector ids derive from chunk content, so read them before the wipe deletes it (worlds-cloudflare#165).
  const ids = options.vectorSearch
    ? await listWorldVectorIds(options.connection, worldId)
    : [];
  await options.connection.batch([
    ...buildWipeAllGraphDataStatements(worldId),
    ...rows.map(({ name }) => ({
      sql: `DELETE FROM ${name} WHERE world_id = ?`,
      args: [worldId],
    })),
  ]);

  if (!options.vectorSearch) {
    return { vectorsPurged: false, vectorsSkipped: true };
  }
  await deleteVectorIds(options.vectorSearch, ids);
  return { vectorsPurged: true, vectorsSkipped: false };
}
