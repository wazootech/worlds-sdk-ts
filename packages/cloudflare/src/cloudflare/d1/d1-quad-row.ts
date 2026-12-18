import type * as rdfjs from "@rdfjs/types";
import {
  fromRdfjsTerm,
  hashQuads,
  quadFromRow,
} from "@wazootech/worlds-sdk/quad-store";
import type { InsertQuadRow } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";

/**
 * quadFromD1Row reconstructs an RDF/JS quad from a D1 `quads` table row with
 * the SDK's shared `quadFromRow`. Rows come from the D1ConnectionDriver as
 * plain column records.
 */
export function quadFromD1Row(row: Record<string, unknown>): rdfjs.Quad {
  return quadFromRow({
    s: String(row.s),
    sType: String(row.s_type),
    p: String(row.p),
    o: String(row.o),
    oType: String(row.o_type),
    oDatatype: optionalText(row.o_datatype),
    oLang: optionalText(row.o_lang),
    oDir: optionalText(row.o_direction),
    g: String(row.g),
    gType: String(row.g_type),
  });
}

/** optionalText reads a nullable TEXT column; NULL stays null. */
function optionalText(value: unknown): string | null {
  return value == null ? null : String(value);
}

/** quadToInsertRow flattens a quad into a D1 insert row with a content-addressed id. */
export async function quadToInsertRow(
  quad: rdfjs.Quad,
): Promise<InsertQuadRow> {
  const [id] = await hashQuads([quad]);
  return buildInsertRow(quad, id);
}

/** buildInsertRow flattens a quad into a D1 insert row under its already-computed content hash. */
export function buildInsertRow(quad: rdfjs.Quad, id: string): InsertQuadRow {
  const subject = quad.subject;
  const object = quad.object;
  const graph = quad.graph;
  return {
    quad_id: id,
    s: subject.value,
    s_type: subject.termType,
    p: quad.predicate.value,
    // fromRdfjsTerm writes a triple term as its JSON text, the rest as value.
    o: fromRdfjsTerm(object).value,
    o_type: object.termType,
    o_datatype:
      object.termType === "Literal"
        ? ((object as rdfjs.Literal).datatype?.value ?? null)
        : null,
    o_lang:
      object.termType === "Literal"
        ? (object as rdfjs.Literal).language || null
        : null,
    ...(object.termType === "Literal" &&
      (object as rdfjs.Literal).direction && {
        o_direction: (object as rdfjs.Literal).direction,
      }),
    g: graph.value,
    g_type: graph.termType,
  };
}
