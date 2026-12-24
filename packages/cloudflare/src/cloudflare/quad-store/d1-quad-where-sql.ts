import {
  buildQuadRowPatternWhere,
  type QuadRowColumns,
  type QuadRowQuery,
  type QuadRowWhere,
} from "@wazootech/worlds-sqlite/sql-core";
import type { D1QuadPattern } from "./d1-quad-sql-types.ts";

export type { QuadRowQuery, QuadRowWhere };

/** D1_QUAD_COLUMNS names D1's quads columns for the shared sql-core builders. */
export const D1_QUAD_COLUMNS: QuadRowColumns = {
  id: "quad_id",
  direction: "o_direction",
  select:
    "quad_id AS id, s, s_type, p, o, o_type, o_datatype, o_lang, o_direction, g, g_type",
};

/** buildD1QuadPatternWhereClause turns a quad pattern into conditions on D1's quads columns. */
export function buildD1QuadPatternWhereClause(
  pattern: D1QuadPattern,
): QuadRowWhere {
  return buildQuadRowPatternWhere(pattern, D1_QUAD_COLUMNS);
}

/**
 * inWorldIndex limits the conditions of a pattern to one world, written for the
 * world indexes. The plus keeps SQLite from the index of that column, since a
 * subject is nearly always in fewer quads than an object, and an object than a
 * graph.
 */
export function inWorldIndex(
  { conditions, args }: QuadRowWhere,
  { subject, object }: D1QuadPattern,
  worldId: string,
): QuadRowWhere {
  const others = subject ? /^[og] = / : object ? /^g = / : /^$/;
  return {
    conditions: [
      ...conditions.map((condition) => condition.replace(others, "+$&")),
      "world_id = ?",
    ],
    args: [...args, worldId],
  };
}

/** d1WorldScope limits a query to one world's rows, or to none when worldId is unset. */
export function d1WorldScope(worldId?: string): QuadRowWhere | undefined {
  return worldId
    ? { conditions: ["world_id = ?"], args: [worldId] }
    : undefined;
}
