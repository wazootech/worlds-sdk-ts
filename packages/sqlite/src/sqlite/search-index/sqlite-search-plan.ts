import type { SearchRequest } from "@wazootech/worlds-sdk";
import {
  buildIncludeExcludeFilterClauses,
  buildKeywordFtsStatement,
  sanitizeFtsQuery,
} from "@/sql-core/mod.ts";
import type { ColumnMapping } from "@/sql-core/mod.ts";
import type { SqlStatement } from "@/sqlite/sqlite-connection-driver.ts";
import { buildSqliteVectorStatement } from "./sqlite-vector-search-sql.ts";
import {
  LEGACY_MODEL_ID,
  LEGACY_VECTOR_TABLE,
} from "./sqlite-vector-tables.ts";

/** CHUNKS_TABLE_COLUMNS maps QuadFilter fields to chunks table column names. */
const CHUNKS_TABLE_COLUMNS: ColumnMapping = {
  subjects: "chunks.subject",
  predicates: "chunks.predicate",
  graphs: "chunks.graph",
};

/** SqliteVectorPlan is the KNN statement for one model's vector table. */
export interface SqliteVectorPlan {
  /** modelId is the model whose table the statement reads. */
  modelId: string;

  /** table is that model's vec0 table. */
  table: string;

  /** statement returns the nearest chunks, best first. */
  statement: SqlStatement;
}

/**
 * SqliteSearchPlan is the executable plan SqliteSearchIndex consumes: an
 * optional keyword statement and one vector statement per model searched.
 * SqliteSearchIndex runs each and merges them by rank. `mode` names what the
 * plan holds: both kinds (`hybrid`), one kind, or nothing to run (`none`).
 */
export interface SqliteSearchPlan {
  mode: "hybrid" | "keyword" | "vector" | "none";
  keyword?: SqlStatement;
  vectors: SqliteVectorPlan[];
  limit: number;
}

/** SqliteQueryVector is a query's embedding for one model's table. */
export interface SqliteQueryVector {
  modelId: string;
  table: string;
  vectorJson: string;
}

/** SqliteSearchPlanOptions are the query vectors and limit of one search. */
export interface SqliteSearchPlanOptions {
  /** vectorJson alone searches `chunks_vec`, as the one-service form does. */
  vectorJson?: string;

  /** vectors are the query's embeddings, one per model searched. */
  vectors?: SqliteQueryVector[];

  /** limit caps each statement's rows. */
  limit: number;

  /** vectorSupported drops every vector statement when false. */
  vectorSupported: boolean;
}

/**
 * buildSqliteSearchPlan returns the plan for a search request: the keyword
 * statement when the query has searchable tokens, and one KNN statement per
 * query vector.
 */
export function buildSqliteSearchPlan(
  request: SearchRequest,
  options: SqliteSearchPlanOptions,
): SqliteSearchPlan {
  const { limit } = options;
  const { whereClauses, filterArgs } = buildIncludeExcludeFilterClauses(
    request,
    CHUNKS_TABLE_COLUMNS,
  );
  const whereFilter =
    whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const vectors = options.vectorSupported
    ? queryVectorsOf(options).map(({ modelId, table, vectorJson }) => ({
        modelId,
        table,
        statement: buildSqliteVectorStatement({
          table,
          vectorJson,
          limit,
          whereFilter,
          filterArgs,
        }),
      }))
    : [];
  // A query with no searchable tokens (pure punctuation, emoji) must not
  // emit `MATCH ""`: FTS5 crashes on an empty match string.
  const sanitizedQuery = request.query?.trim()
    ? sanitizeFtsQuery(request.query)
    : "";
  const keyword = sanitizedQuery
    ? buildKeywordFtsStatement({
        sanitizedQuery,
        limit,
        whereFilter,
        filterArgs,
      })
    : undefined;
  return { mode: modeOf(keyword, vectors), keyword, vectors, limit };
}

function queryVectorsOf(options: SqliteSearchPlanOptions): SqliteQueryVector[] {
  if (options.vectors) return options.vectors;
  if (!options.vectorJson) return [];
  const { vectorJson } = options;
  return [{ modelId: LEGACY_MODEL_ID, table: LEGACY_VECTOR_TABLE, vectorJson }];
}

function modeOf(
  keyword: SqlStatement | undefined,
  vectors: SqliteVectorPlan[],
): SqliteSearchPlan["mode"] {
  if (keyword) return vectors.length > 0 ? "hybrid" : "keyword";
  return vectors.length > 0 ? "vector" : "none";
}
