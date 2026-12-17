import type * as rdfjs from "@rdfjs/types";
import type { Inconsistency } from "@wazootech/reasoner";
import type {
  D1ConnectionDriver,
  D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { DEFAULT_D1_MAX_WRITE_BATCH_SIZE } from "@/cloudflare/d1/d1-batch-executor.ts";
import {
  buildBulkInsertQuads,
  buildDeleteAllDerivedQuads,
  type InsertQuadRow,
} from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import { quadToInsertRow } from "@/cloudflare/d1/d1-quad-row.ts";
import {
  buildRaiseVersion,
  readWorldVersion,
  WorldVersionMovedError,
} from "@/cloudflare/commit/world-version.ts";
import type { InferenceLimits } from "@/cloudflare/inference/inference-limits.ts";
import { loadAssertedQuads } from "@/cloudflare/inference/load-asserted-quads.ts";
import { planInference } from "@/cloudflare/inference/inference-planner.ts";

/** BackfillScope is what one attempt of a backfill needs. */
export interface BackfillScope {
  /** connection reaches the world's database. */
  connection: D1ConnectionDriver;

  /** worldId scopes the backfill to one world of a shared database. */
  worldId?: string;

  /** graphs is the reasoner's named-graph mode. */
  graphs?: "per-graph" | "union";

  /** limits bound the reasoning. */
  limits: InferenceLimits;
}

/** BackfillInferenceReport says what a backfill did. */
export interface BackfillInferenceReport {
  /** assertedQuads is how many asserted quads the reasoner read. */
  assertedQuads: number;

  /** derivedWritten is how many inferred rows exist after the backfill. */
  derivedWritten: number;

  /** derivedRemoved is how many inferred rows were cleared first. */
  derivedRemoved: number;

  /** inconsistencies are the OWL 2 RL `false` rules the data violates. */
  inconsistencies: Inconsistency[];
}

/**
 * backfillOnce reads the world's version before it reads the asserted quads.
 * Its first batch clears the inferred rows only if nothing was written since,
 * and every later batch counts as a write. When the version at the end isn't
 * the one its own batches made, another write got in between them, and it
 * throws `WorldVersionMovedError` so that the caller runs it again.
 */
export async function backfillOnce(
  scope: BackfillScope,
): Promise<BackfillInferenceReport> {
  const { connection, worldId, limits } = scope;
  const version = await readWorldVersion(connection, { worldId });
  const asserted = await loadAssertedQuads(connection, { worldId, limits });
  const plan = planInference({
    assertedBefore: [],
    deletions: [],
    insertions: asserted,
    graphs: scope.graphs,
    limits,
  });
  const derivedRemoved = await countDerived(connection, worldId);

  const batches = writeBatches(
    [
      buildRaiseVersion({ worldId }, { version }),
      buildDeleteAllDerivedQuads(worldId),
    ],
    // OR IGNORE keeps an asserted row asserted when the closure re-derives it.
    buildBulkInsertQuads(await derivedRows(plan.derivedToAdd, worldId), {
      orIgnore: true,
    }),
    buildRaiseVersion({ worldId }),
  );
  for (const batch of batches) await connection.batch(batch);
  if (
    (await readWorldVersion(connection, { worldId })) !==
    version + batches.length
  ) {
    throw new WorldVersionMovedError();
  }
  return {
    assertedQuads: asserted.length,
    derivedWritten: await countDerived(connection, worldId),
    derivedRemoved,
    inconsistencies: plan.inconsistencies,
  };
}

/** writeBatches puts `first` alone and `rest` in batches that each end with `count`. */
export function writeBatches(
  first: D1Statement[],
  rest: D1Statement[],
  count: D1Statement,
): D1Statement[][] {
  const size = DEFAULT_D1_MAX_WRITE_BATCH_SIZE - 1;
  const batches = [first];
  for (let index = 0; index < rest.length; index += size) {
    batches.push([...rest.slice(index, index + size), count]);
  }
  return batches;
}

/** derivedRows turns inferred quads into rows, once each. */
async function derivedRows(
  quads: readonly rdfjs.Quad[],
  worldId: string | undefined,
): Promise<InsertQuadRow[]> {
  const rows = new Map<string, InsertQuadRow>();
  for (const quad of quads) {
    const row = await quadToInsertRow(quad);
    if (!rows.has(row.quad_id)) {
      rows.set(row.quad_id, { ...row, world_id: worldId, derived: 1 });
    }
  }
  return [...rows.values()];
}

/** countDerived counts the world's inferred rows. */
async function countDerived(
  connection: D1ConnectionDriver,
  worldId: string | undefined,
): Promise<number> {
  const { rows } = await connection.execute<{ count: number }>({
    sql: `SELECT COUNT(*) AS count FROM quads WHERE derived = 1${
      worldId ? " AND world_id = ?" : ""
    }`,
    args: worldId ? [worldId] : [],
  });
  return Number(rows[0]?.count ?? 0);
}
