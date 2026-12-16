import type { ModelLiteral, ModelObject, ModelQuad } from "./model-types.ts";

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

/**
 * normalizeLiteral removes differences RDF itself does not make. Each one is a
 * legitimate difference, not a bug:
 * - language tags compare case-insensitively (RDF 1.1 §3.3), so `@EN` is `@en`;
 * - `"x"^^xsd:string` is the simple literal `"x"` (RDF 1.1 §3.3);
 * - rdf:langString and rdf:dirLangString are implied by a language tag.
 */
export function normalizeLiteral(literal: ModelLiteral): ModelLiteral {
  const { value, language, direction } = literal;
  if (language) {
    return direction
      ? { kind: "literal", value, language: language.toLowerCase(), direction }
      : { kind: "literal", value, language: language.toLowerCase() };
  }
  const datatype = literal.datatype;
  if (!datatype || datatype === XSD_STRING || datatype.startsWith(RDF)) {
    return { kind: "literal", value };
  }
  return { kind: "literal", value, datatype };
}

/** normalizeQuad applies normalizeLiteral to every literal in a quad. */
export function normalizeQuad(quad: ModelQuad): ModelQuad {
  return { ...quad, object: normalizeObject(quad.object) };
}

function normalizeObject(object: ModelObject): ModelObject {
  if (object.kind === "literal") return normalizeLiteral(object);
  if (object.kind === "triple") {
    const inner =
      object.object.kind === "literal"
        ? normalizeLiteral(object.object)
        : object.object;
    return { ...object, object: inner };
  }
  return object;
}

/** keyOf renders a term as a stable key (JSON, so no escaping can collide). */
export function keyOf(term: ModelObject | undefined): string {
  return JSON.stringify(term ?? null);
}

/** quadKey renders a normalized quad as a stable key. */
export function quadKey(quad: ModelQuad): string {
  const { subject, predicate, object, graph } = normalizeQuad(quad);
  return `${keyOf(subject)} ${keyOf(predicate)} ${keyOf(object)} ${keyOf(graph)}`;
}
