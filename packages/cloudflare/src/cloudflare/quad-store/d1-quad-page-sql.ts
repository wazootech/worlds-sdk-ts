import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import type { D1QuadPattern } from "./d1-quad-sql-types.ts";
import {
  buildD1QuadPatternWhereClause,
  D1_QUAD_COLUMNS,
} from "./d1-quad-where-sql.ts";

/** TEXT_COLUMNS hold the text of a quad, which can be any length. */
const TEXT_COLUMNS = [
  "s",
  "p",
  "o",
  "o_datatype",
  "o_lang",
  "o_direction",
  "g",
];

/** NULLABLE_COLUMNS are the text columns a row may leave NULL. */
const NULLABLE_COLUMNS = new Set(["o_datatype", "o_lang", "o_direction"]);

/**
 * ROW_BYTES is how many bytes of text a row holds. SQLite stores the length of
 * a value before the value, so octet_length does not read the text itself.
 */
const ROW_BYTES = TEXT_COLUMNS.map((column) =>
  NULLABLE_COLUMNS.has(column)
    ? `COALESCE(octet_length(${column}), 0)`
    : `octet_length(${column})`,
).join(" + ");

/** PageEnd is the last quad of a page, with its predicate or graph if pageOrder is that. */
export interface PageEnd {
  quadId: string;
  term?: string;
}

/** MatchQuadsPageOptions says which page to read and how much of it. */
export interface MatchQuadsPageOptions {
  /** after is the last quad of the page before. */
  after?: PageEnd;

  /** worldIndexed says that the database has the world indexes. */
  worldIndexed?: boolean;

  /** limit is the most rows in the page. */
  limit: number;

  /** maxRowBytes is the longest text a row of the page carries. */
  maxRowBytes: number;
}

/** pageOrder is the column that the world index for a pattern orders by before the id, if any. */
export function pageOrder(
  { subject, predicate, object, graph }: D1QuadPattern,
  worldIndexed: boolean,
): "p" | "g" | undefined {
  if (!worldIndexed) return undefined;
  if (subject || object) return predicate ? undefined : "p";
  return predicate && !graph ? "g" : undefined;
}

/**
 * buildMatchQuadsPage reads one page of the quads matching the pattern, in the
 * order of their ids, or of pageOrder and id. A row with more text than
 * `maxRowBytes` comes without its text, and with its size as `large_bytes`
 * (otherwise null).
 */
export function buildMatchQuadsPage(
  pattern: D1QuadPattern,
  page: MatchQuadsPageOptions,
  worldId?: string,
): { sql: string; args: (string | null)[] } {
  const where = buildD1QuadPatternWhereClause(pattern);
  const { args } = where;
  const worldIndexed = Boolean(worldId && page.worldIndexed);
  // The plus keeps SQLite from the index of that column, since a subject is
  // nearly always in fewer quads than an object, and an object than a graph.
  const conditions =
    worldIndexed && (pattern.subject || pattern.object)
      ? where.conditions.map((condition) =>
          condition.replace(pattern.subject ? /^[og] = / : /^g = /, "+$&"),
        )
      : where.conditions;
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  // Without the table's name, this would be the column that pageColumns selects.
  const order = pageOrder(pattern, worldIndexed);
  if (page.after && order) {
    conditions.push(`(quads.${order}, quad_id) > (?, ?)`);
    args.push(page.after.term!, page.after.quadId);
  } else if (page.after) {
    conditions.push("quad_id > ?");
    args.push(page.after.quadId);
  }
  args.push(String(Math.max(1, Math.floor(page.limit))));
  return {
    sql: `SELECT ${pageColumns(page.maxRowBytes)} FROM quads ${
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")} ` : ""
    }ORDER BY ${order ? `quads.${order}, ` : ""}quad_id ASC LIMIT ?`,
    args,
  };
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
  page: Omit<MatchQuadsPageOptions, "after" | "worldIndexed">,
  worldId?: string,
): { sql: string; args: (string | null)[] } {
  const terms = [
    ["s", pattern.subject],
    ["p", pattern.predicate],
    ["o", pattern.object],
  ] as const;
  const bound = terms.flatMap(([column, term]) =>
    term ? [{ column, value: fromRdfjsTerm(term).value }] : [],
  );
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  return {
    sql: `WITH near AS MATERIALIZED (SELECT rowid AS near_row FROM quads WHERE ${bound
      .map(({ column }) => `${column} = ?`)
      .join(" AND ")} LIMIT ${Math.max(1, Math.floor(page.limit))})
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

/** pageColumns selects a row, or its size as `large_bytes` if its text is too long. */
function pageColumns(maxRowBytes: number): string {
  const fits = `${ROW_BYTES} <= ${Math.max(0, Math.floor(maxRowBytes))}`;
  const text = TEXT_COLUMNS.map(
    (column) => `CASE WHEN ${fits} THEN ${column} END AS ${column}`,
  ).join(", ");
  return `quad_id AS id, s_type, o_type, g_type, ${text}, CASE WHEN NOT (${fits}) THEN ${ROW_BYTES} END AS large_bytes`;
}

/**
 * buildSelectQuadsById reads whole rows by their ids, in any order. CROSS JOIN
 * makes SQLite look up each id, and never scan the quads instead.
 */
export function buildSelectQuadsById(
  quadIds: readonly string[],
  worldId?: string,
): { sql: string; args: string[] } {
  return {
    sql: `SELECT ${D1_QUAD_COLUMNS.select} FROM json_each(?) AS ids CROSS JOIN quads ON quad_id = ids.value${
      worldId ? " AND world_id = ?" : ""
    }`,
    args: [JSON.stringify(quadIds), ...(worldId ? [worldId] : [])],
  };
}
