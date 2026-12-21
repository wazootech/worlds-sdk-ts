import {
  buildChunksFtsTable,
  buildChunksQuadIdIndex,
  buildChunksTable,
  buildChunksTriggers,
} from "@/sql-core/mod.ts";
import {
  SQLITE_QUADS_INDEXES,
  SQLITE_QUADS_TABLE_DDL,
} from "@/sqlite/rdfjs-store/sqlite-quads-ddl.ts";
import {
  checkVectorTable,
  legacyVectorTables,
  SQLITE_MAX_VECTOR_DIMENSIONS,
  type SqliteVectorTable,
} from "@/sqlite/search-index/sqlite-vector-tables.ts";

/** SqliteSchemaBuilderOptions configures schema DDL generation. */
export interface SqliteSchemaBuilderOptions {
  /**
   * vectorSupported enables the sqlite-vec `chunks_vec` vec0 virtual table.
   * When false (sqlite-vec could not be loaded), the schema stays
   * keyword-only and no vec SQL is ever emitted.
   */
  vectorSupported?: boolean;

  /**
   * vectorTables are the vec0 tables to create, one per embedding model.
   * Defaults to one `chunks_vec` table at `vectorDimensions`.
   */
  vectorTables?: readonly SqliteVectorTable[];
}

/**
 * SqliteSchemaBuilder exposes DDL helpers for the L2 search surface over the
 * existing L1 quad table.
 *
 * The `quads` DDL mirrors the L1 `SqliteStore` table exactly (term-keyed rows
 * with a lossless JSON payload) so the store's RDF/JS read path remains the
 * single source of truth; `chunks`/`chunks_fts`/`chunks_vec` are the new
 * materialized search tables. sqlite-vec lives in a `vec0` virtual table
 * keyed by `chunks.id` (sqlite-vec has no F32_BLOB column type like
 * libsql_vector's `vector32`), and RRF fusion is JS-side per the Layer 2 plan.
 */
export class SqliteSchemaBuilder {
  public readonly vectorDimensions: number;
  public readonly vectorSupported: boolean;
  public readonly vectorTables: readonly SqliteVectorTable[];

  public constructor(
    vectorDimensions: number,
    options?: SqliteSchemaBuilderOptions,
  ) {
    const dimensions = Math.floor(Number(vectorDimensions));
    if (
      !Number.isFinite(dimensions) ||
      dimensions < 1 ||
      dimensions > SQLITE_MAX_VECTOR_DIMENSIONS
    ) {
      throw new Error(
        `vectorDimensions must be a finite integer in [1, ${SQLITE_MAX_VECTOR_DIMENSIONS}], received: ${String(
          vectorDimensions,
        )}`,
      );
    }
    this.vectorDimensions = dimensions;
    this.vectorSupported = options?.vectorSupported ?? false;
    this.vectorTables = options?.vectorTables ?? legacyVectorTables(dimensions);
    this.vectorTables.forEach(checkVectorTable);
  }

  /**
   * buildTables returns the idempotent DDL that creates the quads and chunks
   * tables (plus the vec0 table when sqlite-vec is available) in dependency
   * order.
   */
  public buildTables(): string[] {
    const tables = [
      this.buildSqliteQuadsTable(),
      this.buildSqliteChunksTable(),
    ];
    if (this.vectorSupported) {
      tables.push(...this.vectorTables.map(buildVecTable));
    }
    return tables;
  }

  /**
   * buildIndexes returns DDL for the covering indexes the L1 store relies on
   * (term-keyed equality seeks) plus the chunks quad_id index used by
   * deletion sweeps.
   */
  public buildIndexes(): string[] {
    return [...SQLITE_QUADS_INDEXES, this.buildSqliteChunksQuadIdIndex()];
  }

  /**
   * buildSqliteQuadsTable returns the L1 SqliteStore quad table DDL (same
   * shape as the store's constructor so both layers share one table).
   */
  public buildSqliteQuadsTable(): string {
    return SQLITE_QUADS_TABLE_DDL;
  }

  /**
   * buildSqliteChunksTable returns the materialized search chunk table,
   * delegated to the shared sql-core DDL (identical across SQLite-family
   * backends). Vectors are stored in the vec0 `chunks_vec` table keyed by
   * `chunks.id` (sqlite-vec stores embeddings in its own virtual table).
   */
  public buildSqliteChunksTable(): string {
    return buildChunksTable();
  }

  /**
   * buildSqliteChunksQuadIdIndex returns the chunks quad_id lookup index used
   * by content-addressed deletion sweeps (shared sql-core DDL).
   */
  public buildSqliteChunksQuadIdIndex(): string {
    return buildChunksQuadIdIndex();
  }

  /**
   * buildSqliteChunksFtsTable returns the FTS5 virtual table over the chunks
   * content table, delegated to the shared sql-core DDL.
   */
  public buildSqliteChunksFtsTable(): string {
    return buildChunksFtsTable();
  }

  /**
   * buildSqliteChunksTriggers returns the triggers that keep the external
   * FTS5 index in sync with chunks row inserts and deletes (shared sql-core
   * DDL).
   */
  public buildSqliteChunksTriggers(): string[] {
    return buildChunksTriggers();
  }

  /**
   * buildSqliteChunksVecTable returns the DDL of the first vec0 table, which
   * is `chunks_vec` unless `vectorTables` says otherwise. Only emitted when
   * the extension is available.
   */
  public buildSqliteChunksVecTable(): string {
    return buildVecTable(this.vectorTables[0]!);
  }
}

/** buildVecTable returns one vec0 table's DDL, keyed by `chunks.id`. */
function buildVecTable(vectorTable: SqliteVectorTable): string {
  const metric = vectorTable.cosine ? " distance_metric=cosine" : "";
  return `CREATE VIRTUAL TABLE IF NOT EXISTS ${vectorTable.table} USING vec0(
    embedding float[${vectorTable.dimensions}]${metric}
  )`;
}
