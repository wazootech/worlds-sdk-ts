import type * as rdfjs from "@rdfjs/types";
import type { Inconsistency } from "@wazootech/reasoner";
import type {
  D1ConnectionDriver,
  D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import {
  DEFAULT_D1_MAX_WRITE_BATCH_SIZE,
  effectiveLookupChunkSize,
} from "@/cloudflare/d1/d1-batch-executor.ts";
import {
  buildBulkInsertQuads,
  buildDeleteDerivedQuadsByQuadIds,
  buildSelectDerivedIdsPage,
} from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import { buildInsertRow } from "@/cloudflare/d1/d1-quad-row.ts";
import {
  buildRaiseVersion,
  readWorldVersion,
  WorldVersionMovedError,
} from "@/cloudflare/commit/world-version.ts";
import type { InferenceLimits } from "@/cloudflare/inference/inference-limits.ts";
import { loadAssertedQuads } from "@/cloudflare/inference/load-asserted-quads.ts";
import { planInference } from "@/cloudflare/inference/inference-planner.ts";

/** DERIVED_IDS_PAGE_SIZE is how many ids one read returns, about 0.8 MB. */
const DERIVED_IDS_PAGE_SIZE = 10_000;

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

  /** derivedRemoved is how many inferred rows were removed because they no longer follow. */
  derivedRemoved: number;

  /** inconsistencies are the OWL 2 RL `false` rules the data violates. */
  inconsistencies: Inconsistency[];
}

/**
 * backfillOnce reads the world's version before it reads the quads, and writes
 * only the difference between the inferred rows that are stored and those that
 * should be. Its first batch applies only if nothing was written since, and
 * every later batch counts as a write. When the version at the end isn't the
 * one its own batches made, another write got in between them, and it throws
 * `WorldVersionMovedError` so that the caller runs it again.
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
  const wanted = inferredById(plan.derivedToAdd, asserted);
  const stored = await loadDerivedIds(connection, worldId);
  const stale = [...stored].filter((id) => !wanted.has(id));

  const batches = writeBatches(
    buildRaiseVersion({ worldId }, { version }),
    // New rows go first, so that a quad that moves to another graph is never gone.
    [...insertMissing(wanted, stored, worldId), ...deleteStale(stale, worldId)],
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
    derivedWritten: wanted.size,
    derivedRemoved: stale.length,
    inconsistencies: plan.inconsistencies,
  };
}

/**
 * writeBatches spreads `changes` over full batches: the first one begins with
 * `check`, and each later one ends with `count`. No changes need no batch.
 */
export function writeBatches(
  check: D1Statement,
  changes: D1Statement[],
  count: D1Statement,
): D1Statement[][] {
  const size = DEFAULT_D1_MAX_WRITE_BATCH_SIZE - 1;
  const batches: D1Statement[][] = [];
  for (let index = 0; index < changes.length; index += size) {
    const part = changes.slice(index, index + size);
    batches.push(index === 0 ? [check, ...part] : [...part, count]);
  }
  return batches;
}

/** inferredById lists the inferred quads once each, without the asserted ones. */
function inferredById(
  inferred: readonly rdfjs.Quad[],
  asserted: readonly rdfjs.Quad[],
): Map<string, rdfjs.Quad> {
  const ids = hashQuads([...inferred]);
  const byId = new Map(inferred.map((quad, index) => [ids[index]!, quad]));
  for (const id of hashQuads([...asserted])) byId.delete(id);
  return byId;
}

function insertMissing(
  wanted: ReadonlyMap<string, rdfjs.Quad>,
  stored: ReadonlySet<string>,
  worldId: string | undefined,
): D1Statement[] {
  const rows = [...wanted]
    .filter(([id]) => !stored.has(id))
    .map(([id, quad]) => ({
      ...buildInsertRow(quad, id),
      world_id: worldId,
      derived: 1 as const,
    }));
  // OR IGNORE keeps a quad asserted that another write asserts meanwhile.
  return buildBulkInsertQuads(rows, { orIgnore: true });
}

function deleteStale(
  ids: string[],
  worldId: string | undefined,
): D1Statement[] {
  const size = effectiveLookupChunkSize(undefined, worldId !== undefined);
  const statements: D1Statement[] = [];
  for (let index = 0; index < ids.length; index += size) {
    statements.push(
      buildDeleteDerivedQuadsByQuadIds(ids.slice(index, index + size), worldId),
    );
  }
  return statements;
}

/** loadDerivedIds reads the ids of the world's inferred rows. */
async function loadDerivedIds(
  connection: D1ConnectionDriver,
  worldId: string | undefined,
): Promise<Set<string>> {
  const ids = new Set<string>();
  let after = "";
  for (;;) {
    const { rows } = await connection.execute<{ quad_id: string }>(
      buildSelectDerivedIdsPage(after, DERIVED_IDS_PAGE_SIZE, worldId),
    );
    for (const row of rows) ids.add(row.quad_id);
    if (rows.length < DERIVED_IDS_PAGE_SIZE) return ids;
    after = rows.at(-1)!.quad_id;
  }
}
