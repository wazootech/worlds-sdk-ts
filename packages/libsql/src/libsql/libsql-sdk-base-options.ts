import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import type { ProvenanceOptions } from "@wazootech/worlds-sqlite/sql-core";

/**
 * LibsqlWorldsSdkBaseOptions lists configuration shared by quad index LibSQL sdk factories.
 */
export interface LibsqlWorldsSdkBaseOptions extends QuadFilter {
  /** embeddingService is an optional service projected for transforming text literals into comparison vectors. */
  embeddingService?: EmbeddingService;

  /** textSplitter is an optional custom text splitting facility, defaults to sensible character-based splitting. */
  textSplitter?: TextSplitterInterface;

  /** maxLookupChunkSize specifies the maximum number of host parameters allowed in cache query IN clauses before split-chunking. Defaults to a conservative 800 (safely below historical SQLite 999 SQLITE_MAX_VARIABLE_NUMBER variable caps with generous headroom). */
  maxLookupChunkSize?: number;

  /**
   * vectorDimensions pins F32_BLOB width for chunk vectors and must match every
   * embedding produced when embeddingService is set. Defaults to the width of
   * an existing chunks table, else DEFAULT_VECTOR_DIMENSIONS (1536).
   */
  vectorDimensions?: number;

  /**
   * matchPageSize limits rows per LibsqlRdfjsStore.match SQL round-trip on reads (default 1000).
   */
  matchPageSize?: number;

  /**
   * searchIndexOnImport controls when FTS/vector chunk projection runs during import.
   *
   * - `"incremental"` (default when omitted): chunks each quad on commit.
   * - `"deferred"`: persists quads on each import, rebuilds FTS/vector chunks in one pass afterward.
   * - `"disabled"`: skips chunking entirely; caller calls `client.reindex()` before searching.
   */
  searchIndexOnImport?: SearchIndexOnImport;

  /**
   * provenance opts the database in to a record of when each quad was written
   * or removed, by what, and what it replaced, and to history (startHistory,
   * stateAt, erase). Set it on every SDK that writes the database: a commit
   * made without it leaves a gap.
   */
  provenance?: ProvenanceOptions;
}
