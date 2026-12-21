import { RRF_FUSION_K } from "@/sql-core/mod.ts";
import type { SqlStatement } from "@/sqlite/sqlite-connection-driver.ts";
import { checkVectorTable } from "./sqlite-vector-tables.ts";

/** SqliteVectorStatementOptions configures the vector branch plan. */
export interface SqliteVectorStatementOptions {
  /** table is the model's vec0 table, `chunks_vec` by default. */
  table?: string;

  /** vectorJson is the query embedding as a JSON array. */
  vectorJson: string;

  /** limit caps the candidate window (vec0's `k`) and the final rows. */
  limit: number;

  /** whereFilter is the pre-rendered QuadFilter WHERE fragment (may be empty). */
  whereFilter: string;

  /** filterArgs are the bind values referenced by whereFilter. */
  filterArgs: string[];
}

/**
 * buildSqliteVectorStatement emits the sqlite-vec branch plan over one
 * model's vec0 table, joined back to chunks, nearest first.
 * With a filter, the KNN query takes the matching chunk ids as a
 * `rowid IN (...)` constraint, so vec0 picks its nearest `k` among them
 * instead of filtering its nearest `k` afterwards.
 */
export function buildSqliteVectorStatement(
  options: SqliteVectorStatementOptions,
): SqlStatement {
  const { vectorJson, limit, whereFilter, filterArgs } = options;
  const table = options.table ?? "chunks_vec";
  checkVectorTable({ table, dimensions: 1, cosine: false });
  const inFilter =
    whereFilter.length > 0
      ? ` AND rowid IN (SELECT chunks.id FROM chunks ${whereFilter})`
      : "";

  const sql = `
      WITH vec_matches AS (
        SELECT
          rowid,
          row_number() OVER (ORDER BY distance) AS rank_number
        FROM
          ${table}
        WHERE
          embedding MATCH ? AND k = ?${inFilter}
      ), final AS (
        SELECT
          chunks.id AS chunk_id,
          chunks.subject,
          chunks.predicate,
          chunks.graph,
          chunks.value,
          COALESCE(1.0 / (${RRF_FUSION_K} + vec_matches.rank_number), 0.0) AS combined_rank
        FROM
          vec_matches
          JOIN chunks ON chunks.id = vec_matches.rowid
        ORDER BY
          combined_rank DESC
        LIMIT ?
      )
      SELECT * FROM final;
    `;
  // Query vector, k, filter binds, then the final limit.
  return { sql, args: [vectorJson, limit, ...filterArgs, limit] };
}
