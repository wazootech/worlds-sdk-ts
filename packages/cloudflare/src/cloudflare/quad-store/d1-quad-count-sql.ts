import { pageOrder } from "./d1-quad-page-sql.ts";
import type { D1QuadPattern } from "./d1-quad-sql-types.ts";
import {
  buildD1QuadPatternWhereClause,
  inWorldIndex,
  type QuadRowQuery,
} from "./d1-quad-where-sql.ts";

/** CountPage says to count up to `limit` quads of a pattern, after those before. */
export interface CountPage {
  pattern: D1QuadPattern;
  /** after is the `last` of the count before, if any. */
  after: string | null;
  limit: number;
}

/**
 * buildCountTermPage counts the next quads of a term as `term_count`, and the next
 * ones of the whole pattern as `whole_count`: up to `whole.limit`, and one more for
 * every `termsPerWhole` that the term has. `term_last` and `whole_last` say where to
 * go on.
 *
 * It is for a shared database with the world indexes, which have the quads in this
 * order. So a count that goes on doesn't go through the quads before.
 */
export function buildCountTermPage(
  term: CountPage,
  whole: CountPage,
  termsPerWhole: number,
  worldId: string,
): QuadRowQuery {
  const ofTerm = nextQuads(term, worldId);
  const ofWhole = nextQuads(whole, worldId);
  return {
    sql: `WITH term AS MATERIALIZED (
        SELECT COUNT(*) AS term_count, MAX(place) AS term_last FROM (${ofTerm.sql} LIMIT ${term.limit})
      )
      SELECT * FROM term CROSS JOIN (
        SELECT COUNT(*) AS whole_count, MAX(place) AS whole_last
        FROM (${ofWhole.sql} LIMIT MAX(0, ${whole.limit} + (SELECT term_count / ${termsPerWhole} FROM term)))
      )`,
    args: [...ofTerm.args, ...ofWhole.args],
  };
}

/** buildCountPage counts the next quads of a pattern as `whole_count`. */
export function buildCountPage(
  whole: CountPage,
  worldId: string,
): QuadRowQuery {
  const { sql, args } = nextQuads(whole, worldId);
  return {
    sql: `SELECT COUNT(*) AS whole_count, MAX(place) AS whole_last FROM (${sql} LIMIT ${whole.limit})`,
    args,
  };
}

/** nextQuads selects the `place` of each quad in the order of its world index. */
function nextQuads(
  { pattern, after }: CountPage,
  worldId: string,
): QuadRowQuery {
  const where = buildD1QuadPatternWhereClause(pattern);
  const { conditions, args } = inWorldIndex(where, pattern, worldId);
  const order = pageOrder(pattern, true);
  // A line break sorts before all that a predicate can have, so places sort as pages do.
  const place = order ? `${order} || char(10) || quad_id` : "quad_id";
  if (after !== null && order) {
    const end = after.lastIndexOf("\n");
    conditions.push(`(${order}, quad_id) > (?, ?)`);
    args.push(after.slice(0, end), after.slice(end + 1));
  } else if (after !== null) {
    conditions.push("quad_id > ?");
    args.push(after);
  }
  return {
    sql: `SELECT ${place} AS place FROM quads WHERE ${conditions.join(" AND ")} ORDER BY ${order ? `${order}, ` : ""}quad_id`,
    args,
  };
}
