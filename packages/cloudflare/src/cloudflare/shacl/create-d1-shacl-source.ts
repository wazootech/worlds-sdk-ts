import type * as rdfjs from "@rdfjs/types";
import type { ShaclSource } from "@wazootech/worlds-sdk/shacl";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { quadFromD1Row } from "@/cloudflare/d1/d1-quad-row.ts";
import { selectWorldVersion } from "@/cloudflare/commit/world-version.ts";
import { SHAPES_GRAPH } from "./shapes-graph.ts";

/** MAX_SHAPE_QUADS is how large a world's shapes graph may be. */
export const MAX_SHAPE_QUADS = 10_000;

// Values travel as one JSON parameter per statement, which D1 caps at 2 MB.
const VALUES_PER_STATEMENT = 2_000;
const CHARACTERS_PER_STATEMENT = 400_000;

const COLUMNS =
  "s, s_type, p, o, o_type, o_datatype, o_lang, o_direction, g, g_type";

/** D1ShaclSourceOptions scopes what a check reads. */
export interface D1ShaclSourceOptions {
  connection: D1ConnectionDriver;
  worldId?: string;

  /** inferenceEnabled keeps inferred rows out of the shapes. They do count as data. */
  inferenceEnabled?: boolean;
}

/**
 * readShapes reads a world's shapes, and the version the world had then. Without
 * shapes there is no version, because no row carries it.
 */
export async function readShapes(
  options: D1ShaclSourceOptions,
): Promise<{ shapes: rdfjs.Quad[]; version?: number }> {
  const { connection, worldId, inferenceEnabled } = options;
  const version = selectWorldVersion(options);
  // The graph is written out because SQLite uses a partial index only for a
  // condition it can compare with the index's own. One quad over the maximum is
  // enough to see that there are too many.
  const { rows } = await connection.execute<Record<string, unknown>>({
    sql: `SELECT ${COLUMNS}, ${version.sql} FROM quads WHERE g = '${SHAPES_GRAPH}'${
      inferenceEnabled ? " AND derived = 0" : ""
    }${worldId ? " AND world_id = ?" : ""} LIMIT ${MAX_SHAPE_QUADS + 1}`,
    args: [...version.args!, ...(worldId ? [worldId] : [])],
  });
  return {
    shapes: rows.map(quadFromD1Row),
    version: rows[0] && Number(rows[0].world_version),
  };
}

/** createD1ShaclSource reads the facts that a SHACL check asks for from D1. */
export function createD1ShaclSource(
  options: D1ShaclSourceOptions,
): ShaclSource {
  const { connection, worldId } = options;

  async function select(
    condition: string,
    args: string[],
    limit: number,
  ): Promise<rdfjs.Quad[]> {
    const { rows } = await connection.execute<Record<string, unknown>>({
      sql: `SELECT ${COLUMNS} FROM quads WHERE ${condition}${
        // The plus keeps SQLite from looking up the world instead of the values,
        // which would read every quad the world has.
        worldId ? " AND +world_id = ?" : ""
      } LIMIT ${Math.min(Math.floor(limit), Number.MAX_SAFE_INTEGER)}`,
      args: worldId ? [...args, worldId] : args,
    });
    return rows.map(quadFromD1Row);
  }

  /** selectAmong runs one statement per group of values, up to one row over the limit. */
  async function selectAmong(
    column: "s" | "o",
    terms: rdfjs.Term[],
    predicates: string[] | undefined,
    limit: number,
  ): Promise<rdfjs.Quad[]> {
    const found: rdfjs.Quad[] = [];
    const among = (name: string) =>
      `${name} IN (SELECT value FROM json_each(?))`;
    for (const values of groupValues(terms)) {
      const rows = await select(
        `${predicates ? `${among("p")} AND ` : ""}${among(column)} AND g <> '${SHAPES_GRAPH}'`,
        [...(predicates ? [JSON.stringify(predicates)] : []), values],
        limit + 1 - found.length,
      );
      for (const row of rows) found.push(row);
      if (found.length > limit) break;
    }
    return found;
  }

  return {
    shapes: async () => (await readShapes(options)).shapes,
    outgoing: ({ subjects, predicates, limit }) =>
      selectAmong("s", subjects, predicates, limit),
    incoming: ({ objects, predicate, limit }) =>
      selectAmong("o", objects, [predicate], limit),
  };
}

/** groupValues packs the terms' values into JSON lists that fit a D1 parameter. */
function* groupValues(terms: rdfjs.Term[]): Generator<string> {
  let group: string[] = [];
  let characters = 0;
  for (const value of new Set(terms.map((term) => term.value))) {
    const full =
      group.length >= VALUES_PER_STATEMENT ||
      characters + value.length > CHARACTERS_PER_STATEMENT;
    if (full && group.length > 0) {
      yield JSON.stringify(group);
      group = [];
      characters = 0;
    }
    group.push(value);
    characters += value.length;
  }
  if (group.length > 0) yield JSON.stringify(group);
}
