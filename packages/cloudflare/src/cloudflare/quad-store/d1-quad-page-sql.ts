import type { D1QuadPattern } from "./d1-quad-sql-types.ts";
import { buildD1QuadPatternWhereClause } from "./d1-quad-where-sql.ts";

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

/** MatchQuadsPageOptions says which page to read and how much of it. */
export interface MatchQuadsPageOptions {
  /** afterQuadId is the last quad of the page before. */
  afterQuadId?: string;

  /** limit is the most rows in the page. */
  limit: number;

  /** maxRowBytes is the longest text a row of the page carries. */
  maxRowBytes: number;
}

/**
 * buildMatchQuadsPage reads one page of the quads matching the pattern, in the
 * order of their ids. A row with more text than `maxRowBytes` comes without its
 * text, and with its size as `large_bytes` (otherwise null).
 */
export function buildMatchQuadsPage(
  pattern: D1QuadPattern,
  page: MatchQuadsPageOptions,
  worldId?: string,
): { sql: string; args: (string | null)[] } {
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  if (page.afterQuadId) {
    conditions.push("quad_id > ?");
    args.push(page.afterQuadId);
  }
  args.push(String(Math.max(1, Math.floor(page.limit))));
  const fits = `${ROW_BYTES} <= ${Math.max(0, Math.floor(page.maxRowBytes))}`;
  const text = TEXT_COLUMNS.map(
    (column) => `CASE WHEN ${fits} THEN ${column} END AS ${column}`,
  ).join(", ");
  return {
    sql: `SELECT quad_id AS id, s_type, o_type, g_type, ${text}, CASE WHEN NOT (${fits}) THEN ${ROW_BYTES} END AS large_bytes FROM quads ${
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")} ` : ""
    }ORDER BY quad_id ASC LIMIT ?`,
    args,
  };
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
    sql: `SELECT quad_id AS id, s, s_type, p, o, o_type, o_datatype, o_lang, o_direction, g, g_type FROM json_each(?) AS ids CROSS JOIN quads ON quad_id = ids.value${
      worldId ? " AND world_id = ?" : ""
    }`,
    args: [JSON.stringify(quadIds), ...(worldId ? [worldId] : [])],
  };
}
