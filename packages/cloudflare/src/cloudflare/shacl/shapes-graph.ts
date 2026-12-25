import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";

/**
 * OLD_SHAPES_GRAPH is the older address of the named graph that holds a world's
 * SHACL shapes. The index idx_quads_shapes covers it alone.
 */
export const OLD_SHAPES_GRAPH = "https://wazoo.dev/ns/worlds#shapes";

/**
 * SHAPES_GRAPHS are both addresses of that graph. It is the constant of the same
 * name in `@wazootech/worlds-sdk/shacl`, written out so that a world without
 * shapes never loads the validator.
 */
export const SHAPES_GRAPHS: readonly string[] = [
  OLD_SHAPES_GRAPH,
  "https://schema.wazoo.dev/ShapesGraph",
];

/** NOT_SHAPES is the SQL condition for a quad that is data. */
export const NOT_SHAPES = `g NOT IN ('${SHAPES_GRAPHS.join("', '")}')`;

/** ShapesScope names the world whose shapes a query looks for. */
export interface ShapesScope {
  worldId?: string;

  /** worldIndexed says that the database has the world indexes. */
  worldIndexed?: boolean;
}

/**
 * selectShapes selects `columns` of a world's shapes, with one SELECT for each
 * address. A single condition for both would read the whole world where there is no
 * index by world and graph.
 */
export function selectShapes(
  { worldId, worldIndexed }: ShapesScope,
  columns: string,
  options: {
    /** columnArgs are the arguments of `columns`. */
    columnArgs?: unknown[];

    /** assertedOnly leaves out inferred rows. It needs the `derived` column. */
    assertedOnly?: boolean;
  } = {},
): D1Statement {
  const asserted = options.assertedOnly ? " AND derived = 0" : "";
  const selects = SHAPES_GRAPHS.map((graph) => {
    // The graph is written out because SQLite uses a partial index only for a
    // condition it can compare with the index's own. idx_quads_shapes holds the
    // older address alone. Without the world indexes, the other is looked up by its
    // graph: the plus keeps SQLite from looking up the world, and reading all of it.
    const plus = graph === OLD_SHAPES_GRAPH || worldIndexed ? "" : "+";
    const world = worldId ? ` AND ${plus}world_id = ?` : "";
    return `SELECT ${columns} FROM quads WHERE g = '${graph}'${asserted}${world}`;
  });
  return {
    sql: selects.join(" UNION ALL "),
    args: SHAPES_GRAPHS.flatMap(() => [
      ...(options.columnArgs ?? []),
      ...(worldId ? [worldId] : []),
    ]),
  };
}
