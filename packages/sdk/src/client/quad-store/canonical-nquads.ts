import type * as rdfjs from "@rdfjs/types";
import { escapeIri, escapeNQuadsString } from "./escape-nquads.ts";

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/**
 * serializeQuadToCanonicalNQuads serializes a single RDF/JS quad to the
 * canonical N-Quads form (RDF 1.1 N-Quads) emitted by RDFC-1.0 dataset
 * canonicalization (rdf-canonize) for blank-node-free quads: one statement
 * terminated by a trailing newline.
 *
 * Canonical literal rules: plain xsd:string literals omit the datatype,
 * language-tagged literals serialize as "..."@lang, RDF 1.2 directional
 * literals as "..."@lang--dir, and every other datatype as "..."^^<iri>.
 *
 * Blank nodes are serialized with their dataset-local label as-is
 * (label-based, like the Statement Hash scheme); this package does not
 * perform RDFC-1.0's dataset-level blank-node relabeling, so quads with
 * blank nodes are NOT byte-identical to RDFC-1.0 output.
 *
 * RDF 1.2 triple terms serialize in object position as `<<( s p o )>>`
 * (the N-Quads 1.2 form, recursive, single spaces), so a quad with a triple
 * term hashes like any other. RDF 1.2 allows a triple term only as an object,
 * so one in subject or graph position, or a triple term with a graph of its
 * own, is rejected, as are variables.
 */
export function serializeQuadToCanonicalNQuads(quad: rdfjs.Quad): string {
  const subject = serializeTerm(quad.subject, "subject");
  const predicate = serializeTerm(quad.predicate, "predicate");
  const object = serializeTerm(quad.object, "object");
  const graph =
    quad.graph.termType === "DefaultGraph"
      ? ""
      : serializeTerm(quad.graph, "graph");
  return (
    subject +
    " " +
    predicate +
    " " +
    object +
    (graph ? " " + graph : "") +
    " .\n"
  );
}

type QuadPosition = "subject" | "predicate" | "object" | "graph";

function serializeTerm(term: rdfjs.Term, position: QuadPosition): string {
  switch (term.termType) {
    case "NamedNode":
      return "<" + escapeIri(term.value) + ">";
    case "BlankNode":
      return "_:" + term.value;
    case "Literal":
      if (position !== "object") {
        throw new Error(
          "N-Quads cannot serialize a Literal term in " +
            position +
            " position",
        );
      }
      return serializeLiteral(term as rdfjs.Literal);
    case "Quad":
      if (position !== "object") {
        throw new Error(
          "N-Quads cannot serialize a triple term in " + position + " position",
        );
      }
      return serializeTripleTerm(term as rdfjs.Quad);
    case "Variable":
      throw new Error("N-Quads cannot serialize a Variable term");
    default:
      throw new Error("Unsupported RDF term type: " + term.termType);
  }
}

function serializeTripleTerm(triple: rdfjs.Quad): string {
  if (triple.graph.termType !== "DefaultGraph") {
    throw new Error("N-Quads triple terms must be in the default graph");
  }
  return (
    "<<( " +
    serializeTerm(triple.subject, "subject") +
    " " +
    serializeTerm(triple.predicate, "predicate") +
    " " +
    serializeTerm(triple.object, "object") +
    " )>>"
  );
}

function serializeLiteral(literal: rdfjs.Literal): string {
  const lexical = '"' + escapeNQuadsString(literal.value) + '"';
  if (literal.language) {
    const direction = literal.direction ? "--" + literal.direction : "";
    return lexical + "@" + literal.language + direction;
  }
  const datatype = literal.datatype?.value ?? XSD_STRING;
  if (datatype === XSD_STRING) {
    return lexical;
  }
  return lexical + "^^<" + escapeIri(datatype) + ">";
}
