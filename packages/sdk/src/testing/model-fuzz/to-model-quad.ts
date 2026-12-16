import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { normalizeLiteral } from "./normalize-quad.ts";
import type {
  ModelIri,
  ModelObject,
  ModelQuad,
  ModelSubject,
} from "./model-types.ts";

const {
  blankNode,
  defaultGraph,
  literal,
  namedNode,
  quad: createQuad,
} = DataFactory;

function fromIri(term: rdfjs.Term, position: string): ModelIri {
  if (term.termType !== "NamedNode") {
    throw new Error(`unexpected ${term.termType} as ${position}`);
  }
  return { kind: "iri", value: term.value };
}

function fromSubject(term: rdfjs.Term): ModelSubject {
  return term.termType === "BlankNode"
    ? { kind: "blank", label: term.value }
    : fromIri(term, "subject");
}

/** toModelTerm converts a stored RDF/JS object term to the model's form. */
export function toModelTerm(term: rdfjs.Term): ModelObject {
  switch (term.termType) {
    case "Literal": {
      const { value, language, datatype } = term;
      const direction = (term as { direction?: string }).direction;
      return normalizeLiteral({
        kind: "literal",
        value,
        language: language || undefined,
        direction:
          direction === "ltr" || direction === "rtl" ? direction : undefined,
        datatype: datatype.value,
      });
    }
    case "Quad": {
      const object = toModelTerm(term.object);
      if (object.kind === "blank" || object.kind === "triple") {
        throw new Error(`unexpected ${object.kind} inside a triple term`);
      }
      return {
        kind: "triple",
        subject: fromIri(term.subject, "triple subject"),
        predicate: fromIri(term.predicate, "triple predicate"),
        object,
      };
    }
    default:
      return fromSubject(term);
  }
}

/** toModelQuad converts a stored RDF/JS quad to the model's form. */
export function toModelQuad(quad: rdfjs.Quad): ModelQuad {
  const converted: ModelQuad = {
    subject: fromSubject(quad.subject),
    predicate: fromIri(quad.predicate, "predicate"),
    object: toModelTerm(quad.object),
  };
  if (quad.graph.termType !== "DefaultGraph") {
    converted.graph = fromIri(quad.graph, "graph");
  }
  return converted;
}

function toTerm(term: ModelObject): rdfjs.Term {
  switch (term.kind) {
    case "iri":
      return namedNode(term.value);
    case "blank":
      return blankNode(term.label);
    case "triple":
      return createQuad(
        toTerm(term.subject),
        toTerm(term.predicate),
        toTerm(term.object),
      );
    case "literal":
      if (term.language) {
        return term.direction
          ? literal(term.value, {
              language: term.language,
              direction: term.direction,
            })
          : literal(term.value, term.language);
      }
      return term.datatype
        ? literal(term.value, namedNode(term.datatype))
        : literal(term.value);
  }
}

/** fromModelQuad converts a model quad to an RDF/JS quad. */
export function fromModelQuad(quad: ModelQuad): rdfjs.Quad {
  return createQuad(
    toTerm(quad.subject),
    toTerm(quad.predicate),
    toTerm(quad.object),
    quad.graph ? toTerm(quad.graph) : defaultGraph(),
  );
}
