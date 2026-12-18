import { DEFAULT_VECTOR_DIMENSIONS } from "@wazootech/worlds-sdk/search-index";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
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
 * writes). It reads every asserted quad, runs the reasoner once, clears the
 * world's inferred rows, and writes the closure. Asserted rows are never
 * touched, and the size guard (`maxAssertedQuads`) applies before any write.
 *
 * Writes may go on meanwhile. When one gets in, the backfill runs again with
 * it in view, up to `MAX_COMMIT_ATTEMPTS` times, and then throws
 * `ConcurrentWriteError`. It is idempotent. The clear and the writes are
 * separate D1 batches, so a failure part way leaves a subset of the inferred
 * rows: run it again.
 */
export async function backfillInference(
  options: BackfillInferenceOptions,
): Promise<BackfillInferenceReport> {
  const { worldId } = options;
  validateWorldId(worldId, "backfillInference");
  const connection = new D1ConnectionDriver(options.database, { worldId });
  // Fails closed when the database has no quads.derived column.
  await new D1RdfjsStore({
    connection,
    schemaBuilder: new D1SchemaBuilder(
      options.vectorDimensions ?? DEFAULT_VECTOR_DIMENSIONS,
      {
        worldId,
      },
    ),
    worldId,
    requireDerivedColumn: true,
  }).ensureSchema();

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
