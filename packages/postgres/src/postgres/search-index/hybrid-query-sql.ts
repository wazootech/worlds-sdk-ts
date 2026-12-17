import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { replaceNul } from "@/postgres/term/nul-escape.ts";

/** Default search result limit for the hybrid path (mirrors @wazootech/worlds-libsql). */
const DEFAULT_HYBRID_TOP_K = 100;

/** RRF rank-offset constant, consistent with @wazootech/worlds-libsql's 1/(60 + rank). */
const RRF_K = 60;

/** HybridQueryOptions names the chunks table and the inputs of one search. */
export interface HybridQueryOptions {
  chunksTableName: string;
  /** ftsLanguage is the regconfig the chunks table's tsvector was built with. */
  ftsLanguage: string;
  /** vectorJson is the query embedding, absent when there is none. */
  vectorJson?: string;
}

/** HybridQuery is the SQL text and its `$n` parameters, in order. */
export interface HybridQuery {
  sql: string;
  params: unknown[];
}

/**
 * chunkFilterSql translates a QuadFilter into column scoping over the
 * chunks table (subject/predicate/graph IN / NOT IN). The graph column
 * stores the quad's graph value directly — the empty string for the
 * default graph, matching filterQuads.
 */
function chunkFilterSql(
  bind: (value: string) => string,
  include?: QuadFilter["include"],
  exclude?: QuadFilter["exclude"],
): string[] {
  const columns = [
    ["subject", "subjects"],
    ["predicate", "predicates"],
    ["graph", "graphs"],
  ] as const;
  const criteriaSql = (
    criteria: QuadFilter["include"],
    negate: boolean,
  ): string[] =>
    columns.flatMap(([column, key]) => {
      const values = criteria?.[key];
      if (!values?.length) return [];
      const not = negate ? "NOT " : "";
      return [`${column} ${not}IN (${values.map(bind).join(", ")})`];
    });
  return [criteriaSql(include, false), criteriaSql(exclude, true)]
    .filter((parts) => parts.length > 0)
    .map((parts) => `(${parts.join(" AND ")})`);
}

/**
 * buildHybridQuery assembles the RRF fusion SQL over the chunks table,
 * mirroring @wazootech/worlds-libsql's buildSearchQuery structure: ranked
 * keyword matches, ranked vector neighbors, a FULL OUTER JOIN fused by chunk
 * id, and a final topK cut. The QuadFilter applies inside each branch, before
 * its LIMIT, so facts outside the filter cannot fill a branch's window.
 */
export function buildHybridQuery(
  request: SearchRequest,
  options: HybridQueryOptions,
): HybridQuery {
  const params: unknown[] = [];
  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  const table = options.chunksTableName;
  const limit = Math.max(1, Math.floor(request.topK ?? DEFAULT_HYBRID_TOP_K));
  const filter = chunkFilterSql(bind, request.include, request.exclude);
  const and = filter.map((clause) => ` AND ${clause}`).join("");

  const branches: { name: string; sql: string }[] = [];
  if (request.query.trim().length > 0) {
    const query = `plainto_tsquery(${bind(options.ftsLanguage)}::regconfig, ${bind(replaceNul(request.query))})`;
    branches.push({
      name: "fts_matches",
      sql: `SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, ${query}) DESC) AS rank_number
          FROM ${table}
          WHERE tsv @@ ${query}${and}
          ORDER BY rank_number
          LIMIT ${bind(limit)}`,
    });
  }
  if (options.vectorJson) {
    const distance = `embedding <=> ${bind(options.vectorJson)}::vector`;
    // With a filter, OFFSET 0 keeps the planner from ordering by the
    // approximate HNSW index, which filters only after its own top results:
    // the filter's chunks are ranked by exact cosine distance instead.
    const source =
      filter.length > 0
        ? `(SELECT id, embedding FROM ${table} WHERE embedding IS NOT NULL${and} OFFSET 0) AS filtered`
        : table;
    branches.push({
      name: "vec_matches",
      sql: `SELECT id, row_number() OVER (ORDER BY ${distance}) AS rank_number
          FROM ${source}
          ORDER BY ${distance}
          LIMIT ${bind(limit)}`,
    });
  }
  if (branches.length === 0) {
    return {
      sql:
        `SELECT NULL::text AS subject, NULL::text AS predicate, ` +
        `NULL::text AS graph, NULL::text AS text, 0::numeric AS combined_rank ` +
        `WHERE 1 = 0`,
      params: [],
    };
  }

  const names = branches.map((branch) => branch.name);
  const rank = names
    .map((name) => `COALESCE(1.0 / (${RRF_K} + ${name}.rank_number), 0.0)`)
    .join(" + ");
  const from =
    names.length === 2
      ? `fts_matches FULL OUTER JOIN vec_matches ON vec_matches.id = fts_matches.id
          JOIN ${table} c ON c.id = COALESCE(fts_matches.id, vec_matches.id)`
      : `${names[0]} JOIN ${table} c ON c.id = ${names[0]}.id`;
  const sql = `
        WITH ${branches.map((branch) => `${branch.name} AS (${branch.sql})`).join(", ")}, fused AS (
          SELECT c.subject, c.predicate, c.graph, c.text, (${rank}) AS combined_rank
          FROM ${from}
          ORDER BY combined_rank DESC
          LIMIT ${bind(limit)}
        )
        SELECT * FROM fused`;
  return { sql, params };
}
