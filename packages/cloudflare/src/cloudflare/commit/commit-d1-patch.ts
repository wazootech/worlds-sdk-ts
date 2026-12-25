import type {
  CommitResult,
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import { isReplaceImportCommit } from "@wazootech/worlds-sdk/quad-store";
import { planSearchIndexing } from "@wazootech/worlds-sdk/search-index";
import {
  commitSqlPatch,
  planSqlProvenance,
  type SqlProjectionOptions,
  withProvenance,
} from "@wazootech/worlds-sqlite/sql-core";
import { effectiveLookupChunkSize } from "@/cloudflare/d1/d1-batch-executor.ts";
import { DEFAULT_D1_MATCH_PAGE_SIZE } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import type { D1QuadStoreOptions } from "@/cloudflare/quad-store/d1-quad-store.ts";
import { SharedWork } from "@/cloudflare/inference/shared-work.ts";
import { checkD1Patch } from "@/cloudflare/shacl/check-d1-patch.ts";
import type { ShaclViolation } from "@wazootech/worlds-sdk/shacl";
import { isFullRebuild } from "@/cloudflare/search-index/project-search-chunks-options.ts";
import { createD1CommitDialect } from "@/cloudflare/commit/d1-commit-dialect.ts";
import { createD1CommitDriver } from "@/cloudflare/commit/d1-commit-driver.ts";
import { planD1DerivedChanges } from "@/cloudflare/commit/d1-derived-changes.ts";
import { rememberEmbeddings } from "@/cloudflare/commit/remember-embeddings.ts";
import { retryOnConflict } from "@/cloudflare/commit/retry-on-conflict.ts";
import { withWorldVersion } from "@/cloudflare/commit/with-world-version.ts";
import { readWorldVersion } from "@/cloudflare/commit/world-version.ts";

/**
 * commitD1Patch runs one D1 commit through the shared SQL commit core
 * (`commitSqlPatch`). D1 batches are not atomic with the outside-D1 Vectorize
 * index, which the platform forces: vectors sync after the D1 write lands, and
 * a failure there is logged drift that a reindex repairs. An embedding failure
 * throws before anything is written, so the caller can retry. So does a SHACL
 * violation. Imports project
 * chunks during the commit (`searchIndexOnImport` defaults to the shared
 * `"incremental"`); `"deferred"` stays available as an option.
 *
 * Inference and SHACL checks read the world before the batch. When another write
 * gets in between, the batch fails and the commit is planned again. It returns
 * the SHACL warnings and commit ID of the attempt that was written.
 */
export async function commitD1Patch(
  patch: Patch,
  context: TransactionContext | undefined,
  options: D1QuadStoreOptions,
): Promise<CommitResult> {
  const projection = options.searchIndexProjector?.projection;
  const embeddingService =
    projection?.embeddingService &&
    rememberEmbeddings(projection.embeddingService);
  const embeddingModels = projection?.embeddingModels?.map((model) => ({
    ...model,
    service: rememberEmbeddings(model.service),
  }));
  const shared = new SharedWork();
  const { warnings, commitId } = await retryOnConflict(() =>
    tryCommit(patch, context, options, {
      projection: projection && {
        ...projection,
        embeddingService,
        embeddingModels,
      },
      shared,
    }),
  );
  return {
    ...(commitId !== undefined && { commitId }),
    ...(warnings.length > 0 && { warnings }),
  };
}

/** AttemptResult is what one written attempt reports: its SHACL warnings and, with provenance, its commit ID. */
interface AttemptResult {
  warnings: ShaclViolation[];
  commitId?: string;
}

/** tryCommit plans and writes the commit once. */
async function tryCommit(
  patch: Patch,
  context: TransactionContext | undefined,
  options: D1QuadStoreOptions,
  attempts: { projection?: SqlProjectionOptions; shared: SharedWork },
): Promise<AttemptResult> {
  const { connection, worldId, searchIndexProjector: projector } = options;
  const sync = projector?.createVectorSync();
  const driverOptions = {
    ...options,
    connection,
    inferenceEnabled: options.inference?.enabled === true,
    beforePage: sync?.beforePage,
  };
  // Inference depends on every stored fact, unless the import replaces them all.
  const version =
    options.inference?.enabled && !isReplaceImportCommit(context)
      ? await readWorldVersion(connection, options)
      : undefined;
  const derived = options.inference?.enabled
    ? await planD1DerivedChanges(
        patch,
        context,
        { ...options.inference, shared: attempts.shared },
        driverOptions,
      )
    : undefined;
  const checked = await checkD1Patch(patch, context, options, derived);
  const driver = createD1CommitDriver(driverOptions);
  const provenance = options.provenance?.enabled
    ? await planSqlProvenance(patch, context, driver, driverOptions)
    : undefined;
  const indexing = planSearchIndexing(options.searchIndexOnImport, context);
  const dialect = createD1CommitDialect({
    searchQueryBuilder: options.searchQueryBuilder,
    worldId,
    lookupChunkSize: effectiveLookupChunkSize(
      options.maxLookupChunkSize,
      Boolean(worldId),
    ),
    derived,
    onChunkRows: sync?.collect,
  });
  const recorded = provenance
    ? withProvenance(driver, dialect, provenance)
    : { driver, dialect };
  const commit = withWorldVersion(
    recorded.driver,
    recorded.dialect,
    { worldId, worldIndexed: connection.worldIndexed },
    version === undefined ? checked.condition : { version },
  );
  // A wipe deletes the chunk rows whose vector ids are the only record of what to remove from the vector index
  // (worlds-cloudflare#71 item 3, #165), so read those ids first. A deferred rebuild purges too: it re-upserts them.
  const purge = indexing.reindexAfterCommit
    ? isFullRebuild(options)
    : isReplaceImportCommit(context) && indexing.projectDuringCommit;
  if (purge) await sync?.snapshot();
  await commitSqlPatch(patch, context, commit.driver, commit.dialect, {
    filter: options,
    searchIndexOnImport: options.searchIndexOnImport,
    projection: attempts.projection,
    rebuildPageSize: DEFAULT_D1_MATCH_PAGE_SIZE,
    afterWrite: async () => {
      commit.finish();
      await sync?.flush();
    },
  });
  await sync?.flush();
  // Delete the vectors the wipe orphaned, except those written again (#168).
  if (purge) await sync?.reconcile();
  sync?.logDrift(indexing.reindexAfterCommit ? "reindex" : "import");
  return { warnings: checked.warnings, commitId: provenance?.commitId };
}
