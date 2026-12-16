import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { toTextDirection } from "./text-direction.ts";

const { blankNode, literal, namedNode, quad } = DataFactory;

/**
 * EncodedTerm is the JSON form of one term inside a triple term:
 * `["I", iri]`, `["B", label]`, `["L", value, language, direction, datatype]`
 * (absent parts are ""), or `["T", subject, predicate, object]`.
 */
type EncodedTerm =
  | ["I", string]
  | ["B", string]
  | ["L", string, string, string, string]
  | ["T", EncodedTerm, EncodedTerm, EncodedTerm];

/**
 * encodeTripleTerm renders an RDF 1.2 triple term as deterministic JSON, so
 * two equal triple terms always store, and match, as the same text. It writes
 * the same bytes as the copies in worlds-libsql and worlds-cloudflare.
 */
export function encodeTripleTerm(term: rdfjs.BaseQuad): string {
  return JSON.stringify(encodeTerm(term));
}

/** decodeTripleTerm rebuilds the triple term encodeTripleTerm wrote. */
export function decodeTripleTerm(text: string): rdfjs.Quad {
  const encoded = JSON.parse(text) as EncodedTerm;
  if (encoded[0] !== "T") throw new Error("stored value is not a triple term");
  return decodeTriple(encoded);
}

/** encodeTerm renders one term of a triple term. */
function encodeTerm(term: rdfjs.Term): EncodedTerm {
  switch (term.termType) {
    case "NamedNode":
      return ["I", term.value];
    case "BlankNode":
      return ["B", term.value];
    case "Literal":
      return [
        "L",
        term.value,
        term.language,
        term.language ? (toTextDirection(term.direction) ?? "") : "",
        term.language ? "" : term.datatype.value,
      ];
    case "Quad":
      if (term.graph.termType !== "DefaultGraph") {
        throw new Error("a triple term cannot have a graph");
      }
      return [
        "T",
        encodeTerm(term.subject),
        encodeTerm(term.predicate),
        encodeTerm(term.object),
      ];
    default:
      throw new Error(`cannot store a ${term.termType} in a triple term`);
  }
}

/** decodeTerm rebuilds one term of a triple term. */
function decodeTerm(encoded: EncodedTerm): rdfjs.Term {
  switch (encoded[0]) {
    case "I":
      return namedNode(encoded[1]);
    case "B":
      return blankNode(encoded[1]);
    case "L":
      return decodeLiteral(encoded);
    case "T":
      return decodeTriple(encoded);
    default:
      throw new Error("unknown stored triple term part");
  }
}

/** decodeTriple rebuilds a triple term from its parts. */
function decodeTriple(
  encoded: ["T", EncodedTerm, EncodedTerm, EncodedTerm],
): rdfjs.Quad {
  return quad(
    decodeTerm(encoded[1]) as rdfjs.Quad_Subject,
    decodeTerm(encoded[2]) as rdfjs.Quad_Predicate,
    decodeTerm(encoded[3]) as rdfjs.Quad_Object,
  );
}

/** decodeLiteral rebuilds a literal, with its base direction when it has one. */
function decodeLiteral(
  encoded: ["L", string, string, string, string],
): rdfjs.Literal {
  const [, value, language, storedDirection, datatype] = encoded;
  const direction = toTextDirection(storedDirection);
  if (language && direction) return literal(value, { language, direction });
  if (language) return literal(value, language);
  return literal(value, namedNode(datatype));
}
