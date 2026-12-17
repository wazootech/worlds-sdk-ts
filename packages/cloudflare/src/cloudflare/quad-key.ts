import type * as rdfjs from "@rdfjs/types";

/**
 * quadKey identifies a quad in memory: each term's type and value, and a
 * literal's datatype, language and text direction. It is JSON, so no value can
 * run into the next one the way a separator-joined key can. It is never stored;
 * rows are keyed by `hashQuads`.
 */
export function quadKey(quad: rdfjs.Quad): string {
  return JSON.stringify(quadParts(quad));
}

/** quadParts lists the parts of each of a quad's terms. */
function quadParts(quad: rdfjs.BaseQuad): unknown[] {
  return [quad.subject, quad.predicate, quad.object, quad.graph].map(termKey);
}

/** termKey lists the parts of a term that make it equal to another. */
function termKey(term: rdfjs.Term): unknown[] {
  if (term.termType === "Literal") {
    return [
      "L",
      term.value,
      term.datatype.value,
      term.language,
      term.direction ?? "",
    ];
  }
  if (term.termType === "Quad") return ["Quad", quadParts(term)];
  return [term.termType, term.value];
}
