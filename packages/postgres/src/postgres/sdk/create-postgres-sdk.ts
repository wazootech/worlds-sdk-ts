import type { SparqlEngineInterface } from "@wazootech/sparql-engine";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { WorldsSdk, type WorldsSdkInterface } from "@wazootech/worlds-sdk";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import {
  PostgresQuadStore,
  type PostgresProvenanceOptions,
} from "@/postgres/quad-store/mod.ts";
import { PostgresSearchIndex } from "@/postgres/search-index/mod.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/mod.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/**
 * PostgresWorldsSdkOptions configures createPostgresWorldsSdk.
 */
export interface PostgresWorldsSdkOptions {
  /** sql is the SQL surface (postgres.js Sql or the PGlite adapter). */
  sql: PostgresSql;

  /** Table name for quads (defaults to "worlds_quads"). */
  tableName?: string;

  /** Table name for search chunks (defaults to "worlds_search_chunks"). */
  searchChunksTableName?: string;

  /**
   * embeddingService enables hybrid RRF search. When set, the SDK ensures
   * the search chunks schema and search() fuses a tsvector keyword branch
   * with a pgvector cosine branch over reindexed chunks (1/(60 + rank)).
   */
  embeddingService?: EmbeddingService;

  /**
   * vectorDimensions pins the chunk embedding width (default 1536) and
   * validates every embedding produced by embeddingService.
   */
  vectorDimensions?: number;

  /**
   * ftsLanguage is the regconfig for the chunks table's generated tsvector
   * and hybrid keyword queries (default "english").
   */
  ftsLanguage?: string;

  /**
   * textSplitter slices long literal values into multiple chunk rows, at commit
   * and in reindex() (defaults to one chunk per textual literal).
   */
  textSplitter?: TextSplitterInterface;

  /**
   * searchIndexOnImport controls when chunk rows are written when an
   * embeddingService is set (the chunks table is the hybrid index; without a
   * service no chunk rows are kept). "incremental" (default) projects in every
   * commit, so an embedding failure rejects the commit with nothing written;
   * "deferred" skips projection during imports and rebuilds once after them;
   * "disabled" never projects at commit, leaving reindex() to populate.
   */
  searchIndexOnImport?: SearchIndexOnImport;

  /**
   * SPARQL engine to wire as the SDK's sparqlEngine. Defaults to a
   * WazooSparqlEngine over the store with its `createTransaction` hook, so
   * SPARQL updates commit atomically (one SQL transaction per update).
   */
  queryEngine?: SparqlEngineInterface;

  /**
   * provenance turns on durable provenance and history: every import and
   * SPARQL update records what it changed, in its own transaction, and
   * `provenance`, `startHistory`, `stateAt` and `erase` work. Off by default.
   */
  provenance?: PostgresProvenanceOptions;
}

/**
 * createPostgresWorldsSdk assembles a Worlds SDK facade over a PostgreSQL-backed
 * quad store: the dedicated PostgresQuadStore (imports persist through the
 * store's applyPatch, one SQL transaction per import), the dedicated
 * PostgresSearchIndex (SQL keyword scan with the reference's exact matching
 * semantics), and a WazooSparqlEngine wired through the store's
 * createTransaction hook. The quads table (and its secondary indexes) is
 * ensured on construction.
 */
export async function createPostgresWorldsSdk(
  options: PostgresWorldsSdkOptions,
): Promise<WorldsSdkInterface> {
  // Chunk rows exist only for hybrid search, so they are projected at commit
  // exactly when an embedding service creates the chunks table.
  const search = options.embeddingService
    ? {
        searchChunksTableName: options.searchChunksTableName,
        embeddingService: options.embeddingService,
        vectorDimensions: options.vectorDimensions,
        textSplitter: options.textSplitter,
        searchIndexOnImport: options.searchIndexOnImport,
      }
    : undefined;
  const store = new PostgresRdfjsStore({
    sql: options.sql,
    tableName: options.tableName,
    search,
    provenance: options.provenance?.enabled,
  });
  await store.ensureSchema();
  const searchIndex = new PostgresSearchIndex({
    sql: options.sql,
    quadsTableName: options.tableName,
    searchChunksTableName: options.searchChunksTableName,
    embeddingService: options.embeddingService,
    vectorDimensions: options.vectorDimensions,
    ftsLanguage: options.ftsLanguage,
    textSplitter: options.textSplitter,
  });
  if (options.embeddingService) {
    await searchIndex.ensureSchema();
  }
  return new WorldsSdk({
    quadStore: new PostgresQuadStore({
      sql: options.sql,
      tableName: options.tableName,
      search,
      provenance: options.provenance,
    }),
    sparqlEngine:
      options.queryEngine ??
      new WazooSparqlEngine({
        store,
        createTransaction: () => store.createTransaction(),
      }),
    searchIndex,
  });
}
