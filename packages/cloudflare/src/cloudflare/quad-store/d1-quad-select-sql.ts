import {
  buildQuadRowCountQuery,
  buildQuadRowMatchQuery,
  type QuadRowQuery,
} from "@wazootech/worlds-sqlite/sql-core";
import {
  type D1QuadPattern,
  generatePlaceholders,
} from "./d1-quad-sql-types.ts";
import {
  buildD1QuadPatternWhereClause,
  D1_QUAD_COLUMNS,
  d1WorldScope,
  inWorldIndex,
} from "./d1-quad-where-sql.ts";

/** buildSelectExistingQuadIds finds stored ids; `assertedOnly` ignores inferred rows. */
export function buildSelectExistingQuadIds(
  quadIds: string[],
  worldId?: string,
  options: { assertedOnly?: boolean } = {},
): { sql: string; args: string[] } {
  const placeholders = generatePlaceholders(quadIds.length);
  return {
    sql: `SELECT quad_id AS id FROM quads WHERE quad_id IN (${placeholders})${
      options.assertedOnly ? " AND derived = 0" : ""
    }${worldId ? " AND world_id = ?" : ""}`,
    args: worldId ? [...quadIds, worldId] : quadIds,
  };
}

const MEASURED = ["s", "p", "o", "o_datatype", "o_lang", "g"]
  .map((column) => `LENGTH(CAST(COALESCE(${column}, '') AS BLOB))`)
  .join(" + ");

/**
 * buildMeasureAssertedQuads counts the asserted (not inferred) rows and the bytes
 * of UTF-8 in their terms.
 */
export function buildMeasureAssertedQuads(worldId?: string): {
  sql: string;
  args: string[];
} {
  return {
    sql: `SELECT COUNT(*) AS count, COALESCE(SUM(${MEASURED}), 0) AS bytes FROM quads WHERE derived = 0${
      worldId ? " AND world_id = ?" : ""
    }`,
    args: worldId ? [worldId] : [],
  };
}

/** buildSelectAssertedQuadsPage pages the asserted rows by quad_id. */
export function buildSelectAssertedQuadsPage(
  pageOptions: { afterQuadId?: string; limit: number },
  worldId?: string,
): { sql: string; args: string[] } {
  const conditions = ["derived = 0"];
  const args: string[] = [];
  if (worldId) {
    conditions.push("world_id = ?");
    args.push(worldId);
  }
  if (pageOptions.afterQuadId) {
    conditions.push("quad_id > ?");
    args.push(pageOptions.afterQuadId);
  }
  args.push(String(Math.max(1, Math.floor(pageOptions.limit))));
  return {
    sql: `SELECT ${D1_QUAD_COLUMNS.select} FROM quads WHERE ${conditions.join(
      " AND ",
    )} ORDER BY quad_id ASC LIMIT ?`,
    args,
  };
}

/** buildMatchQuadsQuery reads one page of the quads matching a pattern, in id order. */
export function buildMatchQuadsQuery(
  pattern: D1QuadPattern,
  pageOptions?: { afterQuadId?: string; limit?: number },
  worldId?: string,
): QuadRowQuery {
  return buildQuadRowMatchQuery(
    pattern,
    D1_QUAD_COLUMNS,
    pageOptions,
    d1WorldScope(worldId),
  );
}

/**
 * buildCountQuadsQuery counts the quads matching a pattern in a world. Without
 * the world indexes, the plus keeps SQLite from looking up the world instead of
 * a term, which would read every quad the world has. With them, SQLite chooses
 * between a term and a named graph, because a count needs no order and either
 * can find fewer. The default graph usually has more than a subject.
 */
export function buildCountQuadsQuery(
  pattern: D1QuadPattern,
  worldId?: string,
  worldIndexed = false,
): QuadRowQuery {
  const { subject, predicate, object, graph } = pattern;
  if (worldId && worldIndexed && subject && graph?.termType !== "NamedNode") {
    const where = buildD1QuadPatternWhereClause(pattern);
    const { conditions, args } = inWorldIndex(where, pattern, worldId);
    return {
      sql: `SELECT COUNT(*) AS count FROM quads WHERE ${conditions.join(" AND ")}`,
      args,
    };
  }
  return buildQuadRowCountQuery(
    pattern,
    D1_QUAD_COLUMNS,
    worldId && !worldIndexed && (subject || predicate || object)
      ? { conditions: ["+world_id = ?"], args: [worldId] }
      : d1WorldScope(worldId),
  );
}

/** buildSelectDerivedIdsPage pages the ids of the inferred rows by quad_id. */
export function buildSelectDerivedIdsPage(
  afterQuadId: string,
  limit: number,
  worldId?: string,
): { sql: string; args: (string | number)[] } {
  return {
    sql: `SELECT quad_id FROM quads WHERE derived = 1 AND quad_id > ?${
      worldId ? " AND world_id = ?" : ""
    } ORDER BY quad_id ASC LIMIT ?`,
    args: [afterQuadId, ...(worldId ? [worldId] : []), limit],
  };
}

/**
 * buildCountQuadsUpTo counts the quads matching the pattern, and stops at `limit`.
 * With a world, it needs the world indexes.
 */
export function buildCountQuadsUpTo(
  pattern: D1QuadPattern,
  limit: number,
  worldId?: string,
): QuadRowQuery {
  const where = buildD1QuadPatternWhereClause(pattern);
  const { conditions, args } = worldId
    ? inWorldIndex(where, pattern, worldId)
    : where;
  return {
    sql: `SELECT COUNT(*) AS count FROM (SELECT 1 FROM quads WHERE ${conditions.join(" AND ")} LIMIT ${limit})`,
    args,
  };
}
