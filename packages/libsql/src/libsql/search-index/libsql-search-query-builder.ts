import {
  DEFAULT_RRF_K,
  type SearchRequest,
} from "@wazootech/worlds-sdk/search-index";
import { blobTextColumn } from "@/libsql/libsql-text-column.ts";
import {
  buildIncludeExcludeFilterClauses,
  generatePlaceholders,
  sanitizeFtsQuery,
} from "@wazootech/worlds-sqlite/sql-core";
import type { ColumnMapping } from "@wazootech/worlds-sqlite/sql-core";
import {
  buildFtsMatchesSql,
  buildVecMatchesSql,
} from "./libsql-search-matches-sql.ts";

export { sanitizeFtsQuery };

/** CHUNKS_TABLE_COLUMNS maps QuadFilter fields to chunks table column names. */
const CHUNKS_TABLE_COLUMNS: ColumnMapping = {
  subjects: "chunks.subject",
  predicates: "chunks.predicate",
  graphs: "chunks.graph",
};

/** Maximum embedding dimensions accepted by LibsqlSearchQueryBuilder (LibSQL / resource guardrail). */
const LIBSQL_QUERY_BUILDER_MAX_VECTOR_DIMENSIONS = 8192;

export class LibsqlSearchQueryBuilder {
  public readonly vectorDimensions: number;

  public constructor(vectorDimensions: number) {
    const dimensions = Math.floor(Number(vectorDimensions));
    if (
      !Number.isFinite(dimensions) ||
      dimensions < 1 ||
      dimensions > LIBSQL_QUERY_BUILDER_MAX_VECTOR_DIMENSIONS
    ) {
      throw new Error(
        `vectorDimensions must be a finite integer in [1, ${LIBSQL_QUERY_BUILDER_MAX_VECTOR_DIMENSIONS}], received: ${String(
          vectorDimensions,
        )}`,
      );
    }
    this.vectorDimensions = dimensions;
  }

  public buildInsertChunk(insertOptions: {
    quad_id: string;
    subject: string;
    predicate: string;
    graph: string;
    value: string;
    fts_value: string;
    vectorJson?: string | null;
  }): { sql: string; args: (string | number)[] } {
    const hasVector = !!insertOptions.vectorJson;
    const vectorExpr = hasVector ? "vector32(?)" : "NULL";
    const args: (string | number)[] = [
      insertOptions.quad_id,
      insertOptions.subject,
      insertOptions.predicate,
      insertOptions.graph,
      insertOptions.value,
      insertOptions.fts_value,
    ];
    if (hasVector) {
      args.push(insertOptions.vectorJson!);
    }
    return {
      sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector)
          VALUES (?, ?, ?, ?, ?, ?, ${vectorExpr})`,
      args,
    };
  }

  public buildDeleteByQuadIds(quadIds: string[]): {
    sql: string;
    args: string[];
  } {
    const placeholders = generatePlaceholders(quadIds.length);
    return {
      sql: `DELETE FROM chunks WHERE quad_id IN (${placeholders})`,
      args: quadIds,
    };
  }

  public sanitizeFtsQuery(query: string): string {
    return sanitizeFtsQuery(query);
  }

  public buildSearchQuery(
    request: SearchRequest,
    searchBuildOptions: { vectorJson?: string; limit: number },
  ): { sql: string; args: (string | number)[] } {
    const { vectorJson, limit } = searchBuildOptions;
    // The filter applies inside each branch, before its LIMIT.
    const filter = buildIncludeExcludeFilterClauses(
      request,
      CHUNKS_TABLE_COLUMNS,
    );

    const hasQuery = !!request.query && request.query.trim().length > 0;
    const sanitizedQuery = hasQuery ? sanitizeFtsQuery(request.query) : "";
    // A present query with zero searchable tokens (pure punctuation, emoji)
    // must not emit `MATCH ""` — FTS5 crashes on the empty match string.
    const fts = sanitizedQuery
      ? buildFtsMatchesSql(sanitizedQuery, limit, filter)
      : undefined;
    const vec = vectorJson
      ? buildVecMatchesSql(vectorJson, limit, filter)
      : undefined;

    if (vec && fts) {
      return finalSearchSql(
        `vec_matches AS (${vec.sql}), fts_matches AS (${fts.sql})`,
        `(
            COALESCE(1.0 / (${DEFAULT_RRF_K} + fts_matches.rank_number), 0.0) * 1.0 +
            COALESCE(1.0 / (${DEFAULT_RRF_K} + vec_matches.rank_number), 0.0) * 1.0
          )`,
        `fts_matches
          FULL OUTER JOIN vec_matches ON vec_matches.rowid = fts_matches.rowid
          JOIN chunks ON chunks.id = COALESCE(fts_matches.rowid, vec_matches.rowid)`,
        [...vec.args, ...fts.args, limit],
      );
    }

    const single = vec
      ? { name: "vec_matches", part: vec }
      : fts && { name: "fts_matches", part: fts };
    if (single) {
      return finalSearchSql(
        `${single.name} AS (${single.part.sql})`,
        `COALESCE(1.0 / (${DEFAULT_RRF_K} + ${single.name}.rank_number), 0.0)`,
        `${single.name} JOIN chunks ON chunks.id = ${single.name}.rowid`,
        [...single.part.args, limit],
      );
    }

    return {
      sql: "SELECT NULL as subject, NULL as predicate, NULL as graph, NULL as value, 0 as combined_rank WHERE 0 = 1",
      args: [],
    };
  }
}

/** finalSearchSql ranks the joined branch matches and keeps the best `limit`. */
function finalSearchSql(
  matches: string,
  rank: string,
  from: string,
  args: (string | number)[],
): { sql: string; args: (string | number)[] } {
  const sql = `
      WITH ${matches}, final AS (
        SELECT
          ${blobTextColumn("chunks.subject", "subject")},
          ${blobTextColumn("chunks.predicate", "predicate")},
          ${blobTextColumn("chunks.graph", "graph")},
          ${blobTextColumn("chunks.value", "value")},
          ${rank} AS combined_rank
        FROM
          ${from}
        ORDER BY
          combined_rank DESC
        LIMIT ?
      )
      SELECT * FROM final;
    `;
  return { sql, args };
}
