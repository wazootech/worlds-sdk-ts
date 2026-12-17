/** LibsqlSqlPart is one SQL fragment and the values it binds, in order. */
export interface LibsqlSqlPart {
  sql: string;
  args: (string | number)[];
}

/** LibsqlSearchFilterSql is a QuadFilter rendered as WHERE conditions over chunks. */
export interface LibsqlSearchFilterSql {
  whereClauses: string[];
  filterArgs: string[];
}

/**
 * buildFtsMatchesSql selects the `limit` best keyword matches as
 * (rowid, rank_number). With a filter it joins chunks and applies it before
 * the LIMIT, so facts outside the filter cannot fill the candidate window.
 */
export function buildFtsMatchesSql(
  sanitizedQuery: string,
  limit: number,
  filter: LibsqlSearchFilterSql,
): LibsqlSqlPart {
  if (filter.whereClauses.length === 0) {
    return {
      sql: `SELECT rowid, row_number() OVER (ORDER BY rank) AS rank_number
        FROM chunks_fts
        WHERE chunks_fts MATCH ?
        ORDER BY rank
        LIMIT ?`,
      args: [sanitizedQuery, limit],
    };
  }
  return {
    sql: `SELECT chunks.id AS rowid, row_number() OVER (ORDER BY chunks_fts.rank) AS rank_number
        FROM chunks_fts
        JOIN chunks ON chunks.id = chunks_fts.rowid
        WHERE ${["chunks_fts MATCH ?", ...filter.whereClauses].join(" AND ")}
        ORDER BY chunks_fts.rank
        LIMIT ?`,
    args: [sanitizedQuery, ...filter.filterArgs, limit],
  };
}

/**
 * buildVecMatchesSql selects the `limit` nearest vectors as
 * (rowid, rank_number). Without a filter it reads the approximate
 * `idx_chunks_vector` index. `vector_top_k` cannot take a filter, so with one
 * it ranks the filter's chunks by exact cosine distance, the index's metric.
 * That reads every vector the filter lets through.
 */
export function buildVecMatchesSql(
  vectorJson: string,
  limit: number,
  filter: LibsqlSearchFilterSql,
): LibsqlSqlPart {
  if (filter.whereClauses.length === 0) {
    return {
      sql: `SELECT id AS rowid, row_number() OVER (PARTITION BY NULL) AS rank_number
        FROM vector_top_k('idx_chunks_vector', vector32(?), ?)`,
      args: [vectorJson, limit],
    };
  }
  return {
    sql: `SELECT chunks.id AS rowid, row_number() OVER (ORDER BY vector_distance_cos(chunks.vector, vector32(?))) AS rank_number
        FROM chunks
        WHERE ${["chunks.vector IS NOT NULL", ...filter.whereClauses].join(" AND ")}
        ORDER BY rank_number
        LIMIT ?`,
    args: [vectorJson, ...filter.filterArgs, limit],
  };
}
