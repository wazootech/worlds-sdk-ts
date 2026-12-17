import type {
  ReindexRequest,
  ReindexResponse,
  SearchIndexInterface,
  SearchRequest,
  SearchResponse,
  SearchResult,
} from "@wazootech/worlds-sdk/search-index";
import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import { rebuildPostgresChunks } from "@/postgres/commit/postgres-rebuild.ts";
import {
  DEFAULT_CHUNKS_TABLE,
  DEFAULT_VECTOR_DIMENSION,
  IDENTITY_TEXT_SPLITTER,
  MAX_VECTOR_DIMENSION,
} from "@/postgres/commit/search-projection.ts";
import { embedQuery } from "./embed-query.ts";
import { keywordScanSearch } from "./keyword-scan.ts";
import { buildHybridQuery } from "./hybrid-query-sql.ts";
import { quoteFtsLanguage } from "@/postgres/schema/postgres-schema-builder.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/**
 * PostgresSearchIndexOptions defines configuration options for PostgresSearchIndex.
 */
export interface PostgresSearchIndexOptions {
  sql: PostgresSql;
  quadsTableName?: string;
  searchChunksTableName?: string;

  /**
   * embeddingService optionally projects text into dense vectors. When set,
   * search() runs hybrid RRF fusion (keyword FTS + vector cosine over the
   * chunks table, which commits populate) and reindex() rebuilds the chunk
   * `embedding` column. When unset, search() keeps the reference's exact keyword scan
   * over the live quads table and reindex() writes text-only chunk rows.
   */
  embeddingService?: EmbeddingService;

  /**
   * vectorDimensions pins the chunk embedding width and, when set, is used
   * to validate every embedding produced by embeddingService (and to size
   * the chunks table created by ensureSchema). Defaults to the schema
   * default of 1536; when omitted, dimension mismatches surface as Postgres
   * errors instead of being checked up front.
   */
  vectorDimensions?: number;

  /**
   * ftsLanguage is the regconfig used for the chunks table's generated
   * tsvector and the hybrid keyword branch's plainto_tsquery (default
   * "english"). Must match the language the chunks table was created with.
   */
  ftsLanguage?: string;

  /**
   * textSplitter slices long literal values into multiple chunk rows at commit and
   * in reindex() (each row embedded and FTS-indexed separately), consistent
   * with @wazootech/worlds-libsql. Defaults to an identity splitter (one chunk per
   * textual literal, the original behavior).
   */
  textSplitter?: TextSplitterInterface;
}

/** HybridChunkRow is one fused search row from the chunks table. */
interface HybridChunkRow {
  subject: string;
  predicate: string;
  graph: string;
  text: string;
  combined_rank: string | number;
}

/**
 * PostgresSearchIndex is a PostgreSQL-backed search index satisfying
 * SearchIndexInterface.
 *
 * Two search modes:
 *
 * - Keyword-only (no embeddingService): mirrors the reference
 *   `RdfjsSearchIndex` semantics exactly (object-text-only matching per the
 *   worlds-libsql#22 contract, case-insensitive substring, textual-literal
 *   filter, QuadFilter graph scoping) as a SQL scan over the live quads
 *   table — so keyword parity is a property of the backend, not of shared
 *   JS. All matches are returned with score 1.0 (no topK cut), like the
 *   reference.
 *
 * - Hybrid (embeddingService set): Reciprocal Rank Fusion over the
 *   reindexed chunks table, consistent with @wazootech/worlds-libsql — a keyword
 *   branch (`tsv @@ plainto_tsquery(ftsLanguage, ...)` ranked with
 *   `ts_rank_cd`) and a vector branch (`embedding <=> query_embedding`
 *   cosine, LIMIT topK), each ranked 1..topK and fused as
 *   `1/(60 + rank)` summed. A query-time embedding failure degrades to the
 *   keyword branch alone; an empty query runs the vector branch alone.
 */
export class PostgresSearchIndex implements SearchIndexInterface {
  private readonly sql: PostgresSql;
  private readonly tableName: string;
  private readonly chunksTableName: string;
  private readonly embeddingService?: EmbeddingService;
  private readonly vectorDimensions: number;
  private readonly ftsLanguage: string;
  private readonly textSplitter: TextSplitterInterface;

  constructor(options: PostgresSearchIndexOptions) {
    this.sql = options.sql;
    this.tableName = options.quadsTableName ?? "worlds_quads";
    this.chunksTableName =
      options.searchChunksTableName ?? DEFAULT_CHUNKS_TABLE;
    this.embeddingService = options.embeddingService;
    this.vectorDimensions =
      options.vectorDimensions ?? DEFAULT_VECTOR_DIMENSION;
    this.ftsLanguage = options.ftsLanguage ?? "english";
    this.textSplitter = options.textSplitter ?? IDENTITY_TEXT_SPLITTER;
    // Validate eagerly so a typo surfaces at construction, not at query time.
    quoteFtsLanguage(this.ftsLanguage);
    if (
      !Number.isInteger(this.vectorDimensions) ||
      this.vectorDimensions < 1 ||
      this.vectorDimensions > MAX_VECTOR_DIMENSION
    ) {
      throw new Error(
        `vectorDimensions must be a finite integer in [1, ${MAX_VECTOR_DIMENSION}], ` +
          `received: ${String(this.vectorDimensions)}`,
      );
    }
  }

  /**
   * Performs keyword search across PostgreSQL quads with the reference's
   * exact matching semantics: textual literals only (xsd:string and
   * rdf:langString), case-insensitive substring on the object text,
   * QuadFilter scoping, and result ids derived the same way as the
   * reference. Like the reference, all matches are returned (no topK cut).
   *
   * When an embeddingService is configured, search() instead returns fused
   * hybrid results over the reindexed chunks table (see hybridSearch).
   */
  async search(request: SearchRequest): Promise<SearchResponse> {
    if (this.embeddingService) {
      return await this.hybridSearch(request, this.embeddingService);
    }
    return await keywordScanSearch(this.sql, this.tableName, request);
  }

  /**
   * hybridSearch fuses a tsvector keyword branch and a pgvector cosine
   * branch over the reindexed chunks table with Reciprocal Rank Fusion
   * (`1/(60 + rank)` summed), consistent with @wazootech/worlds-libsql. An embedding
   * failure degrades to the keyword branch alone; an empty query runs the
   * vector branch alone. Requires the chunks table (see ensureSchema).
   */
  private async hybridSearch(
    request: SearchRequest,
    embeddingService: EmbeddingService,
  ): Promise<SearchResponse> {
    const vectorJson = await embedQuery(
      request.query,
      embeddingService,
      this.vectorDimensions,
    );
    const { sql, params } = buildHybridQuery(request, {
      chunksTableName: this.chunksTableName,
      ftsLanguage: this.ftsLanguage,
      vectorJson,
    });
    const rows = await this.sql.unsafe<HybridChunkRow>(sql, params);

    const minScore = request.minScore ?? 0;
    const results: SearchResult[] = [];
    for (const row of rows) {
      const score = Number(row.combined_rank);
      if (score < minScore) continue;
      const base = {
        subject: row.subject,
        predicate: row.predicate,
        graph: row.graph,
        text: row.text,
      };
      results.push({
        id: await buildSearchResultId(base),
        ...base,
        score,
      });
    }
    return { results };
  }

  /**
   * ensureSchema creates the search chunks table (pgvector embedding column,
   * generated tsvector in the configured ftsLanguage, HNSW cosine index, GIN
   * tsvector index) — idempotent. Called by createPostgresWorldsSdk when an
   * embedding service is configured; direct users must run it (or the shared
   * schema builder) before hybrid search or reindex.
   */
  public async ensureSchema(): Promise<void> {
    const dimension = this.vectorDimensions;
    const ftsLanguage = quoteFtsLanguage(this.ftsLanguage);
    await this.sql.unsafe(`CREATE EXTENSION IF NOT EXISTS vector`);
    await this.sql.unsafe(
      `CREATE TABLE IF NOT EXISTS ${this.chunksTableName} (` +
        "id TEXT PRIMARY KEY," +
        "graph TEXT NOT NULL," +
        "subject TEXT NOT NULL," +
        "predicate TEXT NOT NULL," +
        "text TEXT NOT NULL," +
        `embedding vector(${dimension}),` +
        `tsv tsvector GENERATED ALWAYS AS (to_tsvector(${ftsLanguage}, text)) STORED` +
        ")",
    );
    await this.sql.unsafe(
      `CREATE INDEX IF NOT EXISTS idx_${this.chunksTableName}_embedding ` +
        `ON ${this.chunksTableName} USING hnsw (embedding vector_cosine_ops)`,
    );
    await this.sql.unsafe(
      `CREATE INDEX IF NOT EXISTS idx_${this.chunksTableName}_tsv ` +
        `ON ${this.chunksTableName} USING gin (tsv)`,
    );
  }

  /**
   * Rebuilds the search chunk table from the durable quads through the shared
   * SQL core (`rebuildSqlSearchIndex`): keyset-pages the quads (optionally
   * scoped by include/exclude), splits textual literals into chunk rows via the
   * configured textSplitter, and, with an embedding service, fills each chunk's
   * `embedding` column. Commits already project chunks (see
   * `searchIndexOnImport`), so reindex is the full rebuild: use it after a
   * schema, splitter, or embedding-model change, or for rows written before
   * commit-time projection existed. Keyword search without an embedding
   * service scans the live quads table and does not need it.
   *
   * Each page is chunked and embedded before anything is written, then its
   * chunk rows are replaced in one SQL transaction, so a failure writes nothing
   * for that page and leaves earlier pages indexed. An unscoped rebuild clears
   * every chunk row in its first page's transaction, so pages after a failure
   * stay unindexed until the rebuild is run again. The rebuild as a whole is
   * not one transaction, because embedding calls an external service.
   */
  async reindex(request?: ReindexRequest): Promise<ReindexResponse> {
    return await rebuildPostgresChunks(
      {
        sql: this.sql,
        quadsTableName: this.tableName,
        searchChunksTableName: this.chunksTableName,
        embeddingService: this.embeddingService,
        vectorDimensions: this.vectorDimensions,
        textSplitter: this.textSplitter,
      },
      request,
    );
  }
}
