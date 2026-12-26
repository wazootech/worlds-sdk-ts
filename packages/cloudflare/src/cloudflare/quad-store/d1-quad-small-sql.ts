import type { D1QuadPattern } from "./d1-quad-sql-types.ts";
import {
  buildD1QuadPatternWhereClause,
  type QuadRowQuery,
  type QuadRowWhere,
} from "./d1-quad-where-sql.ts";
import { pageColumns } from "./d1-quad-page-sql.ts";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";

/** Bound is a column that must have a value. */
interface Bound {
  column: string;
  value: string;
}

/** boundTerms are the columns of the pattern's terms, with their values. */
function boundTerms(pattern: Partial<D1QuadPattern>): Bound[] {
  const { subject, predicate, object, graph } = pattern;
  return Object.entries({
    s: subject,
    p: predicate,
    o: object,
    g: graph,
  }).flatMap(([column, term]) =>
    term ? [{ column, value: fromRdfjsTerm(term).value }] : [],
  );
}

/** SmallMatchOptions says how many rows to look at, and how long a text each may carry. */
export interface SmallMatchOptions {
  limit: number;
  maxRowBytes: number;
}

/**
 * buildMatchFewQuads reads all the quads matching the pattern, in any order, if
 * an index finds them within `limit` rows. Every row has the number of rows
 * checked as `scanned`, and one row with a null id says nothing matched. When
 * `scanned` reaches `limit`, matches may be missing.
 *
 * The limit applies to the subject, predicate and object alone. The indexes do
 * not hold the world, so a common term could otherwise read the rows of every
 * other world. With the graph, SQLite would scan the default graph's rows.
 */
export function buildMatchFewQuads(
  pattern: D1QuadPattern,
  page: SmallMatchOptions,
  worldId?: string,
): QuadRowQuery {
  const most = Math.max(1, Math.floor(page.limit));
  const bound = boundTerms({ ...pattern, graph: null });
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  return {
    sql: `WITH near AS MATERIALIZED (SELECT rowid AS near_row FROM quads WHERE ${bound
      .map(({ column }) => `${column} = ?`)
      .join(" AND ")} LIMIT ${most})
      SELECT total.scanned, matched.*
      FROM (SELECT COUNT(*) AS scanned FROM near) AS total
      LEFT JOIN (
        SELECT ${pageColumns(page.maxRowBytes)}
        FROM near CROSS JOIN quads ON quads.rowid = near_row
        WHERE ${conditions.join(" AND ")}
      ) AS matched ON TRUE`,
    args: [...bound.map(({ value }) => value), ...args],
  };
}

/**
 * buildMatchQuadsAmong looks at the first `limit` quads that have the `terms`,
 * in one world if `worldId` is given, and `where` says which of them match. It
 * returns a row for each: the quad if it matches, else one with a null id. So
 * fewer than `limit` rows hold all the matches.
 */
export function buildMatchQuadsAmong(
  terms: Partial<D1QuadPattern>,
  where: QuadRowWhere,
  page: SmallMatchOptions,
  worldId?: string,
): QuadRowQuery {
  const found = boundTerms(terms);
  if (worldId) found.push({ column: "world_id", value: worldId });
  return {
    sql: `SELECT ${pageColumns(page.maxRowBytes)}
      FROM (
        SELECT CASE WHEN ${where.conditions.join(" AND ")} THEN rowid END AS match_row
        FROM quads WHERE ${found
          .map(({ column }) => `${column} = ?`)
          .join(" AND ")} LIMIT ${Math.max(1, Math.floor(page.limit))}
      ) LEFT JOIN quads ON quads.rowid = match_row`,
    args: [...where.args, ...found.map(({ value }) => value)],
  };
}

/**
 * buildMatchQuadsOfTerms looks up each of the `values` in an index of `column`,
 * and stops at `limit` quads that have one of them and the other terms of the
 * pattern. It returns a row for each: the quad if it is in the world and matches
 * the whole pattern, else one with a null id. `value_index` is the index of its
 * value. So fewer than `limit` rows hold all the matches, and `limit` rows hold
 * those of every value before the highest index among them.
 *
 * CROSS JOIN makes SQLite look up each value, and ORDER BY makes it do so in order.
 * The rowid of json_each has that order without sorting; its key does not.
 * `inWorld` is for a database with the world indexes, which find only quads of
 * the world.
 */
export function buildMatchQuadsOfTerms(
  { column, values }: { column: "s" | "o"; values: readonly string[] },
  pattern: D1QuadPattern,
  page: SmallMatchOptions,
  worldId?: string,
  inWorld = false,
): QuadRowQuery {
  const bound = boundTerms({ ...pattern, graph: null });
  if (worldId && inWorld) bound.push({ column: "world_id", value: worldId });
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  const lookup = [
    `quads.${column} = terms.value`,
    ...bound.map((one) => `quads.${one.column} = ?`),
  ];
  return {
    sql: `SELECT value_index, ${pageColumns(page.maxRowBytes)}
      FROM (
        SELECT terms.key AS value_index, CASE WHEN ${conditions.join(" AND ") || "TRUE"} THEN quads.rowid END AS match_row
        FROM json_each(?) AS terms CROSS JOIN quads ON ${lookup.join(" AND ")}
        ORDER BY terms.rowid LIMIT ${Math.max(1, Math.floor(page.limit))}
      ) LEFT JOIN quads ON quads.rowid = match_row`,
    args: [...args, JSON.stringify(values), ...bound.map(({ value }) => value)],
  };
}

/** buildCountQuadsUpTo counts the quads matching the pattern, and stops at `limit`. */
export function buildCountQuadsUpTo(
  pattern: D1QuadPattern,
  limit: number,
  worldId?: string,
): QuadRowQuery {
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  return {
    sql: `SELECT COUNT(*) AS count FROM (SELECT 1 FROM quads WHERE ${conditions.join(" AND ")} LIMIT ${limit})`,
    args,
  };
}

/** buildMatchQuadById looks for the pattern's quad under one id, by the key of the table. */
export function buildMatchQuadById(
  pattern: D1QuadPattern,
  quadId: string,
  maxRowBytes: number,
  worldId?: string,
): QuadRowQuery {
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  return {
    sql: `SELECT ${pageColumns(maxRowBytes)} FROM quads WHERE quad_id = ?${
      worldId ? " AND world_id = ?" : ""
    } AND ${conditions.join(" AND ")}`,
    args: [quadId, ...(worldId ? [worldId] : []), ...args],
  };
}
