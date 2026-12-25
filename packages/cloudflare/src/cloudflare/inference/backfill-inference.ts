import { DEFAULT_VECTOR_DIMENSIONS } from "@wazootech/worlds-sdk/search-index";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { openD1Database } from "@/cloudflare/schema/d1-schema-memory.ts";
import { validateWorldId } from "@/cloudflare/validate-world-id.ts";
import { retryOnConflict } from "@/cloudflare/commit/retry-on-conflict.ts";
import { resolveInferenceLimits } from "@/cloudflare/inference/inference-limits.ts";
import type { InferenceOptions } from "@/cloudflare/d1-client-base-options.ts";
import { backfillOnce, type BackfillInferenceReport } from "./backfill-once.ts";

export type { BackfillInferenceReport } from "./backfill-once.ts";

/** BackfillInferenceOptions selects the world and the reasoning settings. */
export interface BackfillInferenceOptions {
  /** database is the D1 binding. */
  database: D1DatabaseLike;

  /** worldId scopes the backfill to one world of a shared database. */
  worldId?: string;

  /** inference carries `graphs` and the limits, as for commits. */
  inference?: Omit<InferenceOptions, "enabled">;

  /** vectorDimensions matches the chunks table (default 1536). */
  vectorDimensions?: number;
}

/**
 * backfillInference materializes inference for a world that already holds
 * data, which enabling `inference` alone does not do (it only reacts to later
 * writes). It reads every asserted quad, runs the reasoner once, and compares
 * the result with the inferred rows that are stored. It adds the missing ones,
 * then removes those that no longer follow, so a run that finds nothing to
 * change writes nothing. Asserted rows are never touched, and the size guard
 * (`maxAssertedQuads`) applies before any write.
 *
 * Writes may go on meanwhile. When one gets in, the backfill runs again with
 * it in view, up to `MAX_COMMIT_ATTEMPTS` times, and then throws
 * `ConcurrentWriteError`. It is idempotent. Many changes take several D1
 * batches, so a failure part way leaves some of them undone: run it again.
 */
export async function backfillInference(
  options: BackfillInferenceOptions,
): Promise<BackfillInferenceReport> {
  const { worldId } = options;
  validateWorldId(worldId, "backfillInference");
  // Fails closed when the database has no quads.derived column.
  const connection = await openD1Database({
    database: options.database,
    schemaBuilder: new D1SchemaBuilder(
      options.vectorDimensions ?? DEFAULT_VECTOR_DIMENSIONS,
      { worldId },
    ),
    requireDerivedColumn: true,
  });

  const scope = {
    connection,
    worldId,
    graphs: options.inference?.graphs,
    limits: resolveInferenceLimits(options.inference),
  };
  let report: BackfillInferenceReport | undefined;
  await retryOnConflict(async () => {
    report = await backfillOnce(scope);
  });
  return report!;
}
