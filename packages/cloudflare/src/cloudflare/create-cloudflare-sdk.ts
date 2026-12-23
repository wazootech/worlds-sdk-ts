import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { DEFAULT_VECTOR_DIMENSIONS } from "@wazootech/worlds-sdk/search-index";
import { HISTORY_OFF } from "@wazootech/worlds-sdk/quad-store";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import {
  CloudflareSearchIndex,
  D1SearchIndexProjector,
} from "@/cloudflare/search-index/mod.ts";
import { vectorizeSearchIndex } from "@/cloudflare/search-index/vector-search/mod.ts";
import type { VectorizeIndexLike } from "@/cloudflare/search-index/vector-search/mod.ts";
import { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import type { D1ClientBaseOptions } from "@/cloudflare/d1-client-base-options.ts";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { ProvenanceSparqlEngine } from "@/cloudflare/provenance/provenance-sparql-engine.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { openD1Database } from "@/cloudflare/schema/d1-schema-memory.ts";
import { D1SearchQueryBuilder } from "@/cloudflare/search-index/d1-search-query-builder.ts";
import { validateWorldId } from "@/cloudflare/validate-world-id.ts";

/**
 * CloudflareWorldsSdkOptions configures Cloudflare D1 execution through D1RdfjsStore and quad indexes.
 */
export interface CloudflareWorldsSdkOptions extends D1ClientBaseOptions {
  /** database is the raw D1 binding (miniflare or a real Worker binding). */
  database: D1DatabaseLike;

  /**
   * databaseKey is an object that lives as long as the database's binding, such
   * as `env.DB`. The isolate remembers under it that the schema is set up. Pass
   * it when `database` is a wrapper made for each request; it defaults to
   * `database`. Never pass one object for two databases.
   */
  databaseKey?: object;

  /**
   * worldId scopes all quad and search-index operations when provided.
   * Required when `vectorize` is set: the Vectorize index is shared across
   * worlds, so an unscoped SDK would write and query vectors across them.
   */
  worldId?: string;

  /**
   * candidateCount sizes the search-index candidate pool at the SQL level
   * (provider-internal per the hosted search contract, worlds-api#30 D2).
   * Routes pass `max(limit, world.topK)`. Defaults to the search index's
   * `limit` (100) when unset.
   */
  candidateCount?: number;

  /**
   * vectorize is the Cloudflare Vectorize binding for the outside-D1 vector
   * index (Phase C, worlds-api#1). The index must register `world_id` as a
   * filterable metadata property. When set (with an embeddingService), imports
   * populate vectors and searches fuse keyword + vector rankings.
   */
  vectorize?: VectorizeIndexLike;

  /**
   * vectorizeDimensions is the width of the `vectorize` index (default 1536).
   * With `embeddingModels`, every model must be at most this wide; narrower
   * vectors are padded with zeros.
   */
  vectorizeDimensions?: number;
}

/**
 * createCloudflareWorldsSdk synthesizes a WorldsSdk for D1-backed quad indexes.
 *
 * The factory assembles the three strategy objects internally: a
 * D1ConnectionDriver over the raw D1 binding, a D1SchemaBuilder, and a
 * D1SearchQueryBuilder. Callers pass the plain D1 database binding.
 */
export async function createCloudflareWorldsSdk(
  options: CloudflareWorldsSdkOptions,
): Promise<WorldsSdkInterface> {
  validateWorldId(options.worldId, "createCloudflareWorldsSdk");
  if (options.vectorize && !options.worldId) {
    throw new Error(
      "createCloudflareWorldsSdk: worldId is required when vectorize is set; the Vectorize index is shared across worlds (worlds-cloudflare#41)",
    );
  }
  const vectorDimensions =
    options.vectorDimensions ?? DEFAULT_VECTOR_DIMENSIONS;
  const schema = new D1SchemaBuilder(vectorDimensions, {
    worldId: options.worldId,
    provenance: options.provenance?.enabled === true,
  });
  const requireDerivedColumn = options.inference?.enabled === true;
  const connection = await openD1Database({
    database: options.database,
    databaseKey: options.databaseKey,
    schemaBuilder: schema,
    requireDerivedColumn,
  });
  const searchQuery = new D1SearchQueryBuilder(vectorDimensions, {
    worldId: options.worldId,
  });

  const d1RdfjsStore = new D1RdfjsStore({
    connection,
    matchPageSize: options.matchPageSize,
    maxLookupChunkSize: options.maxLookupChunkSize,
    maxWriteBatchSize: options.maxWriteBatchSize,
    schemaBuilder: schema,
    worldId: options.worldId,
    requireDerivedColumn,
  });

  const textSplitter =
    options.textSplitter ??
    new RecursiveCharacterTextSplitter({ chunkSize: 1000 });

  const vectorSearch =
    options.vectorize && options.worldId
      ? vectorizeSearchIndex(options.vectorize, options.worldId, options)
      : undefined;

  const searchIndexProjector = new D1SearchIndexProjector({
    ...options,
    connection,
    searchQueryBuilder: searchQuery,
    textSplitter,
    vectorSearch,
  });

  const searchIndex = new CloudflareSearchIndex({
    ...options,
    connection,
    searchQueryBuilder: searchQuery,
    textSplitter,
    vectorSearch,
  });

  const quadStore = new D1QuadStore({
    ...options,
    connection,
    store: d1RdfjsStore,
    searchQueryBuilder: searchQuery,
    searchIndexProjector,
  });

  const sparqlEngine = new ProvenanceSparqlEngine({
    store: d1RdfjsStore,
    quadStore,
  });

  return new WorldsSdk({
    quadStore,
    searchIndex,
    sparqlEngine,
    // D1 keeps no history yet; with provenance off, say what turns it on.
    history: options.provenance?.enabled ? undefined : HISTORY_OFF,
  });
}
