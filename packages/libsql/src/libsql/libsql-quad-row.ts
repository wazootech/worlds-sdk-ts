import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { toRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";
import { textColumnValue } from "./libsql-text-column.ts";
import { parseLiteralDirection } from "./literal-direction.ts";

const { literal, quad } = DataFactory;

/**
 * quadFromLibsqlRow reconstructs an RDF/JS quad from a LibSQL `quads` table row.
 * Rows come from the LibsqlConnectionDriver, which exposes plain column records
 * (not the @libsql/client array-like Row). s, p, o and g are read as BLOBs
 * (see blobTextColumn) so a value containing U+0000 comes back whole.
 */
export function quadFromLibsqlRow(row: Record<string, unknown>): rdfjs.Quad {
  const subject = toRdfjsTerm({
    termType: String(row.s_type),
    value: textColumnValue(row.s),
  }) as rdfjs.Quad_Subject;
  const predicate = toRdfjsTerm({
    termType: "NamedNode",
    value: textColumnValue(row.p),
  }) as rdfjs.Quad_Predicate;
  const graph = toRdfjsTerm({
    termType: String(row.g_type),
    value: textColumnValue(row.g),
  }) as rdfjs.Quad_Graph;

  return quad(subject, predicate, objectFromLibsqlRow(row), graph);
}

/**
 * objectFromLibsqlRow rebuilds the object term. A directional literal is built
 * here because the shared `toRdfjsTerm` has no direction (worlds-sdk-ts#332).
 * A triple term (`o_type` "Quad") is decoded by `toRdfjsTerm`.
 */
function objectFromLibsqlRow(row: Record<string, unknown>): rdfjs.Quad_Object {
  const direction = parseLiteralDirection(row.o_dir);
  if (row.o_type === "Literal" && row.o_lang && direction) {
    return literal(textColumnValue(row.o), {
      language: String(row.o_lang),
      direction,
    });
  }
  return toRdfjsTerm({
    termType: String(row.o_type),
    value: textColumnValue(row.o),
    language: row.o_lang ? String(row.o_lang) : undefined,
    datatype: row.o_datatype ? String(row.o_datatype) : undefined,
  }) as rdfjs.Quad_Object;
}
