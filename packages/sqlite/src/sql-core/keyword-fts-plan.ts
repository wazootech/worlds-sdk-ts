import type { QuadFilter } from "@wazootech/worlds-sdk";
import { DEFAULT_RRF_K } from "@wazootech/worlds-sdk/search-index";
import type { SqlStatement } from "./sql-statement.ts";

/**
 * RRF_FUSION_K is the reciprocal rank fusion constant in every rank formula
 * sql-core emits: the SDK's DEFAULT_RRF_K, shared by every store.
 */
export const RRF_FUSION_K = DEFAULT_RRF_K;

/** ColumnMapping maps QuadFilter dimensions to SQL column names. */
export interface ColumnMapping {
  subjects: string;
  predicates: string;
  graphs: string;
}

/**
 * generatePlaceholders generates a comma-delimited set of parameterized
 * SQLite bound variables.
 */
export function generatePlaceholders(count: number): string {
  return Array(count).fill("?").join(", ");
}

/**
 * buildIncludeExcludeFilterClauses builds parameterized WHERE fragments from a
 * QuadFilter using the given column mapping (shared verbatim across the
 * sqlite, libsql and D1 query builders). Each list is one JSON parameter,
 * whatever its length, because D1 allows 100 parameters per query.
 */
export function buildIncludeExcludeFilterClauses(
  filter: QuadFilter | undefined,
  columnMapping: ColumnMapping,
): { whereClauses: string[]; filterArgs: string[] } {
  const whereClauses: string[] = [];
  const filterArgs: string[] = [];

  const filterConfigurations = [
    {
      values: filter?.exclude?.subjects,
      column: columnMapping.subjects,
      operator: "NOT IN",
    },
    {
      values: filter?.exclude?.predicates,
      column: columnMapping.predicates,
      operator: "NOT IN",
    },
    {
      values: filter?.exclude?.graphs,
      column: columnMapping.graphs,
      operator: "NOT IN",
    },
    {
      values: filter?.include?.subjects,
      column: columnMapping.subjects,
      operator: "IN",
    },
    {
      values: filter?.include?.predicates,
      column: columnMapping.predicates,
      operator: "IN",
    },
    {
      values: filter?.include?.graphs,
      column: columnMapping.graphs,
      operator: "IN",
    },
  ] as const;

  for (const { values, column, operator } of filterConfigurations) {
    if (values?.length) {
      whereClauses.push(
        `${column} ${operator} (SELECT value FROM json_each(?))`,
      );
      filterArgs.push(JSON.stringify(values));
    }
  }

  return { whereClauses, filterArgs };
}

/** BuildKeywordFtsStatementOptions configures the keyword branch plan. */
export interface BuildKeywordFtsStatementOptions {
  /** sanitizedQuery is the quoted FTS5 match expression from sanitizeFtsQuery. */
  sanitizedQuery: string;

  /** limit caps the candidate window inside the FTS CTE and the final rows. */
  limit: number;

  /** whereFilter is the pre-rendered QuadFilter WHERE fragment (may be empty). */
  whereFilter: string;

  /** filterArgs are the bind values referenced by whereFilter. */
  filterArgs: string[];
}

/**
 * buildKeywordFtsStatement emits the FTS5 keyword branch plan over the
 * `chunks`/`chunks_fts` pair: an fts_matches CTE ranked by FTS5 rank, joined
 * back to chunks so subject/predicate/graph/value ride along, scored with
 * reciprocal rank fusion. With a filter, the CTE joins chunks and applies it
 * before its LIMIT, so facts outside the filter cannot fill the candidate
 * window. Callers fuse this branch with their own vector branch (JS-side or
 * in-SQL) — sql-core never assumes a fusion locus.
 */
export function buildKeywordFtsStatement(
  options: BuildKeywordFtsStatementOptions,
): SqlStatement {
  const { sanitizedQuery, limit, whereFilter, filterArgs } = options;
  const filtered = whereFilter.length > 0;

  // Without a filter, rank the FTS rows alone: no join before the LIMIT.
  const matches = filtered
    ? `SELECT
          chunks.id AS rowid,
          row_number() OVER (ORDER BY chunks_fts.rank) AS rank_number
        FROM
          chunks_fts
          JOIN chunks ON chunks.id = chunks_fts.rowid AND chunks_fts MATCH ?
        ${whereFilter}
        ORDER BY
          chunks_fts.rank
        LIMIT ?`
    : `SELECT
          rowid,
          row_number() OVER (ORDER BY rank) AS rank_number
        FROM
          chunks_fts
        WHERE
          chunks_fts MATCH ?
        ORDER BY
          rank
        LIMIT ?`;

  const sql = `
      WITH fts_matches AS (
        ${matches}
      ), final AS (
        SELECT
          chunks.id AS chunk_id,
          chunks.subject,
          chunks.predicate,
          chunks.graph,
          chunks.value,
          COALESCE(1.0 / (${RRF_FUSION_K} + fts_matches.rank_number), 0.0) AS combined_rank
        FROM
          fts_matches
          JOIN chunks ON chunks.id = fts_matches.rowid
        ORDER BY
          combined_rank DESC
        LIMIT ?
      )
      SELECT * FROM final;
    `;
  // Match expression, filter binds, candidate limit, then the final limit.
  return { sql, args: [sanitizedQuery, ...filterArgs, limit, limit] };
}
