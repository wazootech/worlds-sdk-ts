import type {
  SearchRequest,
  SearchResponse,
  SearchResult,
} from "@wazootech/worlds-sdk/search-index";
import { escapeLike } from "@/postgres/sql/escape-like.ts";
import { buildSearchResultId } from "@wazootech/worlds-sdk/search-index";
import { fromQuadRow } from "@/postgres/rdfjs-store/quad-record.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { hasNul } from "@/postgres/term/nul-escape.ts";
import { quadFilterSql } from "./quad-filter-sql.ts";

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";
const RDF_LANGSTRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";

/**
 * ESCAPED_OBJECT selects rows whose object value is stored escaped (it holds
 * U+0000), which SQL can't compare as text; they are matched after decoding.
 */
const ESCAPED_OBJECT = `payload->'o'->>'x' IS NOT NULL`;

/**
 * keywordScanSearch is the parity keyword path: a SQL scan over the live
 * quads table matching the reference's exact semantics, which are textual
 * literals only (xsd:string and rdf:langString), case-insensitive substring
 * on the object text, QuadFilter scoping, and every match returned with score
 * 1.0 (no topK cut). An object value holding U+0000 is matched in JS after
 * decoding; a query holding U+0000 can only match such values.
 */
export async function keywordScanSearch(
  sql: PostgresSql,
  tableName: string,
  request: SearchRequest,
): Promise<SearchResponse> {
  const query = request.query;
  const params: string[] = [XSD_STRING, RDF_LANGSTRING];
  const bind = (value: string): string => {
    params.push(value);
    return `$${params.length}`;
  };
  // No unescaped value holds U+0000, so such a query skips the text match.
  const objectMatch = hasNul(query)
    ? ESCAPED_OBJECT
    : `(lower(payload->'o'->>'v') LIKE '%' || ` +
      `lower(${bind(escapeLike(query))}) || '%' ESCAPE '\\' ` +
      `OR ${ESCAPED_OBJECT})`;
  const where: string[] = [
    `payload->'o'->>'t' = 'L'`,
    `payload->'o'->>'dt' IN ($1, $2)`,
    objectMatch,
    ...quadFilterSql(bind, request.include, request.exclude),
  ];
  const sqlText = `SELECT payload FROM ${tableName} WHERE ${where.join(" AND ")}`;
  const rows = await sql.unsafe<{ payload: string }>(sqlText, params);

  const lowerQuery = query.toLowerCase();
  const results: SearchResult[] = [];
  for (const row of rows) {
    const quad = fromQuadRow({ payload: row.payload });
    const text = quad.object.value;
    if (hasNul(text) && !text.toLowerCase().includes(lowerQuery)) continue;
    const base = {
      subject: quad.subject.value,
      predicate: quad.predicate.value,
      graph: quad.graph.value,
      text,
    };
    results.push({ id: await buildSearchResultId(base), ...base, score: 1.0 });
  }
  return { results };
}
