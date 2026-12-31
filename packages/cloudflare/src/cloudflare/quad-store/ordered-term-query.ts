import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { pageColumns } from "./d1-quad-page-sql.ts";
import type { QuadRow } from "./d1-quad-sql-types.ts";

/** MAX_VALUE_LISTS is how many arrays the values are split into. D1 allows 100 parameters. */
const MAX_VALUE_LISTS = 50;

/** TermBatch lists distinct term values in SQLite text order. */
export interface TermBatch {
  column: "s" | "o";
  values: readonly string[];
  predicate?: string;
}

/** TermPage specifies the response budget and the last row of a split term. */
interface TermPage {
  limit: number;
  maxRowBytes: number;
  after?: QuadRow;
}

/** orderedTermQuery uses the world subject/object index or the standalone
 * SPOG/OPSG index. Quads that tie in the latter come in the order of their ids.
 * Their rowids would need no sorting, but a quad that is deleted and added again
 * gets a new one, so it could come twice.
 */
export function orderedTermQuery(
  { column, values, predicate }: TermBatch,
  { limit, maxRowBytes, after }: TermPage,
  worldId?: string,
): D1Statement {
  const other = column === "s" ? "o" : "s";
  const keys = [
    ...(predicate === undefined ? ["p"] : []),
    ...(worldId ? [] : [other, "g"]),
    "quad_id",
  ];
  const order = keys.map((key) => "quads." + key).join(", ");
  const conditions: string[] = [];
  const args: unknown[] = [];
  if (after) {
    conditions.push(
      `${column} = ? AND (${order}) > (${keys.map(() => "?").join(", ")})`,
    );
    args.push(
      after[column],
      ...keys.map((key) => (key === "quad_id" ? after.id : after[key])),
    );
  } else {
    // Bind JSON arrays. Only integer positions enter the SQL. Unlike
    // IN (SELECT ... FROM json_each), this avoids billing a scan of the list.
    // Each ->> walks its array up to the position, so many short arrays take
    // far less time than one long one.
    const size = Math.ceil(values.length / MAX_VALUE_LISTS);
    const slots = values.map(
      (_, index) => `?${Math.floor(index / size) + 1} ->> ${index % size}`,
    );
    conditions.push(`${column} IN (${slots.join(", ")})`);
    for (let from = 0; from < values.length; from += size)
      args.push(JSON.stringify(values.slice(from, from + size)));
  }
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  if (predicate !== undefined) {
    conditions.push("p = ?");
    args.push(predicate);
  }
  return {
    sql: `SELECT ${pageColumns(maxRowBytes)}
      FROM quads WHERE ${conditions.join(" AND ")}
      ORDER BY quads.${column}, ${order} LIMIT ${limit}`,
    args,
  };
}
