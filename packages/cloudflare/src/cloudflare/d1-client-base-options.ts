import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import type { SearchIndexOnImport } from "@wazootech/worlds-sdk/search-index";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";

/**
 * InferenceOptions turns on OWL 2 RL materialization for one world. Off by
 * default: without it the commit path is unchanged and `quads.derived` is not
 * required.
 */
export interface InferenceOptions {
  /** enabled opts the world in. `{ enabled: false }` is the same as omitting it. */
  enabled: boolean;

  /**
   * graphs is the reasoner's named-graph mode. `"per-graph"` (default) lists
   * each entailed quad in the graph(s) that entail it alone, else in
   * `https://wazoo.dev/ns/reasoner#derived`; `"union"` merges all graphs and
   * lists everything in the default graph.
   */
  graphs?: "per-graph" | "union";

  /**
   * maxAssertedQuads is how many asserted quads the world may hold (default
   * 8000). Each commit reasons over all of them. A commit that would exceed this
   * or a limit below fails with `InferenceSizeGuardError` before writing anything.
   */
  maxAssertedQuads?: number;

  /** maxAssertedBytes is how many bytes of UTF-8 those quads may have (default 2000000). */
  maxAssertedBytes?: number;

  /**
   * maxDerivedQuads is how many quads the reasoner may infer (default 45000). What
   * it infers only for its own use counts too, so a world can reach this with fewer
   * inferred rows.
   */
  maxDerivedQuads?: number;

  /**
   * maxDerivedSize is how many characters the inferred quads may have (default
   * 3000000), counting a term each time it is repeated.
   */
  maxDerivedSize?: number;

  /**
   * maxWork is how many steps one commit may reason for (default 4000000; three times
   * that when it deletes, since it then reasons over the world before and after). A
   * step takes less than a microsecond.
   */
  maxWork?: number;
}

/**
 * ProvenanceOptions turns on durable provenance for one world. Off by default:
 * without it no record is written and the `provenance` table is not created.
 */
export interface ProvenanceOptions {
  /** enabled opts the world in. `{ enabled: false }` is the same as omitting it. */
  enabled: boolean;

  /**
   * history set to false leaves the correction chains out of provenance queries:
   * `history` comes back empty, and `records` is unchanged. A chain grows with
   * every correction of a value, so set it when you only need the records.
   */
  history?: boolean;
}

/**
 * ShaclOptions controls how writes are checked against the world's SHACL shapes,
 * which are the quads in `https://wazoo.dev/ns/worlds#shapes`.
 */
export interface ShaclOptions {
  /** enabled set to false stores every write unchecked. Checking is on by default. */
  enabled?: boolean;

  /**
   * maxCheckedFacts is how many stored quads one check may read (default 50000). A
   * write that needs more fails with `ShaclLimitError`.
   */
  maxCheckedFacts?: number;
}

/**
 * D1ClientBaseOptions lists configuration shared by quad index Cloudflare D1 client factories.
 */
export interface D1ClientBaseOptions extends QuadFilter {
  /** embeddingService is an optional service projected for transforming text literals into comparison vectors. */
  embeddingService?: EmbeddingService;

  /** textSplitter is an optional custom text splitting facility, defaults to sensible character-based splitting. */
  textSplitter?: TextSplitterInterface;

  /** maxLookupChunkSize specifies the maximum number of host parameters allowed in cache query IN clauses before split-chunking. Defaults to 100 (D1's 100-bound-params/statement cap). */
  maxLookupChunkSize?: number;

  /**
   * vectorDimensions pins F32_BLOB width for chunk vectors and must match every embedding produced when embeddingService is set (default 1536).
   */
  vectorDimensions?: number;

  /**
   * matchPageSize limits rows per D1RdfjsStore.match SQL round-trip on reads (default 1000).
   */
  matchPageSize?: number;

  /** maxWriteBatchSize caps how many statements are sent per D1 batch, and so how many a commit may hold and still be atomic. Defaults to 2,000, the largest count measured fine on a real D1 at every vector dimension (Cloudflare documents no per-batch statement cap; the 100 limit is bound parameters per statement, a separate cap). */
  maxWriteBatchSize?: number;

  /** maxBatchWeight caps the estimated serialized bytes per D1 batch (default 16 MiB, 2x under the 32 MiB Worker-to-D1 RPC limit measured on a real D1). A commit is atomic only if it fits this and `maxWriteBatchSize`; heavy rows (1,536-dim vectors) hit this first. */
  maxBatchWeight?: number;

  /**
   * searchIndexOnImport controls when FTS/vector chunk projection runs during import.
   *
   * - `"incremental"` (default): chunks each quad on commit, so an import embeds only the quads it writes.
   * - `"deferred"`: persists quads on each import, then rebuilds FTS/vector chunks for the whole world in one pass.
   * - `"disabled"`: skips chunking entirely; caller calls `client.reindex()` before searching.
   */
  searchIndexOnImport?: SearchIndexOnImport;

  /**
   * inference opts this world in to OWL 2 RL materialization on write. Needs
   * the `quads.derived` column (see migrations/0001-quads-derived-column.sql).
   */
  inference?: InferenceOptions;

  /**
   * provenance opts this world in to a record of when each quad was written or
   * removed, by what, and what it replaced. Set it on every SDK that writes the
   * world: a commit made without it leaves a gap.
   */
  provenance?: ProvenanceOptions;

  /**
   * shacl controls the check of each write against the world's own shapes. It is on
   * by default and does nothing for a world without shapes.
   */
  shacl?: ShaclOptions;
}
