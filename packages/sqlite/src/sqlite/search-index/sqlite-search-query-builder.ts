import type { SearchRequest } from "@wazootech/worlds-sdk";
import { generatePlaceholders, sanitizeFtsQuery } from "@/sql-core/mod.ts";
import type { SqlStatement } from "@/sqlite/sqlite-connection-driver.ts";
import {
  buildSqliteSearchPlan,
  type SqliteSearchPlan,
  type SqliteSearchPlanOptions,
} from "./sqlite-search-plan.ts";
import {
  checkVectorTable,
  LEGACY_VECTOR_TABLE,
  legacyVectorTables,
  SQLITE_MAX_VECTOR_DIMENSIONS,
  type SqliteVectorTable,
} from "./sqlite-vector-tables.ts";

export type {
  SqliteQueryVector,
  SqliteSearchPlan,
  SqliteVectorPlan,
} from "./sqlite-search-plan.ts";

/** SqliteSearchQueryBuilderOptions configures vector SQL generation. */
export interface SqliteSearchQueryBuilderOptions {
  /**
   * vectorSupported gates every vec0 statement. When false the builder never
   * references a vec0 table (keyword-only degradation).
   */
  vectorSupported?: boolean;

  /** vectorTables are the vec0 tables deletes cover; one `chunks_vec` by default. */
  vectorTables?: readonly SqliteVectorTable[];
}

/**
 * SqliteSearchQueryBuilder emits the SQL of the L2 search surface: FTS5
 * keyword queries over chunks_fts (via the shared sql-core keyword plan),
 * sqlite-vec queries over each model's vec0 table, and the chunk writes and
 * deletes that keep every table in step. Result rows carry the chunks columns
 * so the search index needs no second round-trip.
 */
export class SqliteSearchQueryBuilder {
  public readonly vectorDimensions: number;
  public readonly vectorSupported: boolean;
  public readonly vectorTables: readonly SqliteVectorTable[];

  public constructor(
    vectorDimensions: number,
    options?: SqliteSearchQueryBuilderOptions,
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

  /** sanitizeFtsQuery exposes the FTS5 query sanitizer for callers and tests. */
  public sanitizeFtsQuery(query: string): string {
    return sanitizeFtsQuery(query);
  }

  /**
   * buildInsertChunk builds one chunks insert. Vector inserts for the chunk
   * follow it, through buildInsertVecForLastChunk.
   */
  public buildInsertChunk(insertOptions: {
    quad_id: string;
    subject: string;
    predicate: string;
    graph: string;
    value: string;
    fts_value: string;
  }): SqlStatement {
    const { quad_id, subject, predicate, graph, value, fts_value } =
      insertOptions;
    return {
      sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value)
          VALUES (?, ?, ?, ?, ?, ?)`,
      args: [quad_id, subject, predicate, graph, value, fts_value],
    };
  }

  /**
   * buildInsertVecForLastChunk inserts one embedding into a vec0 table, keyed
   * by the chunks row inserted last on the same connection
   * (`last_insert_rowid()`). Neither the FTS trigger nor a vec0 insert changes
   * it, so a chunk's vectors for several models can follow it in one batch.
   */
  public buildInsertVecForLastChunk(
    vectorJson: string,
    table: string = LEGACY_VECTOR_TABLE,
  ): SqlStatement {
    checkVectorTable({ table, dimensions: 1, cosine: false });
    return {
      sql: `INSERT INTO ${table} (rowid, embedding) VALUES (last_insert_rowid(), ?)`,
      args: [vectorJson],
    };
  }

  /** buildClearChunks removes every chunk row and vector, for a full rebuild. */
  public buildClearChunks(): SqlStatement[] {
    return [
      ...this.liveTables().map((table) => ({
        sql: `DELETE FROM ${table}`,
        args: [],
      })),
      { sql: "DELETE FROM chunks", args: [] },
    ];
  }

  /**
   * buildDeleteByQuadIds builds the statements that sweep every chunk of the
   * given content-addressed quad ids, and its vector in every table. FTS rows
   * are removed by the chunks_ad trigger.
   */
  public buildDeleteByQuadIds(quadIds: string[]): SqlStatement[] {
    const placeholders = generatePlaceholders(quadIds.length);
    return [
      ...this.liveTables().map((table) => ({
        sql: `DELETE FROM ${table} WHERE rowid IN (SELECT id FROM chunks WHERE quad_id IN (${placeholders}))`,
        args: [...quadIds],
      })),
      {
        sql: `DELETE FROM chunks WHERE quad_id IN (${placeholders})`,
        args: [...quadIds],
      },
    ];
  }

  /**
   * buildSearchQuery returns the plan for a search request: the keyword
   * statement when the query has searchable tokens, and one KNN statement per
   * query vector. `vectorJson` alone searches `chunks_vec`.
   */
  public buildSearchQuery(
    request: SearchRequest,
    options: Omit<SqliteSearchPlanOptions, "vectorSupported">,
  ): SqliteSearchPlan {
    return buildSqliteSearchPlan(request, {
      ...options,
      vectorSupported: this.vectorSupported,
    });
  }

  private liveTables(): string[] {
    return this.vectorSupported
      ? this.vectorTables.map((vectorTable) => vectorTable.table)
      : [];
  }
}
