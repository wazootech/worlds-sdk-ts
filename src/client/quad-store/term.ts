import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";

const { namedNode, blankNode, literal, defaultGraph } = DataFactory;

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** TextDirection is the base direction of an RDF 1.2 directional literal. */
export type TextDirection = "ltr" | "rtl";

/** Term is the backend-neutral serializable record for one RDF term. */
export interface Term {
  /** termType is the RDF/JS term type discriminator. */
  termType: string;

  /** value is the lexical or IRI value for the term. */
  value: string;

  /** language is the optional language tag for Literal terms. */
  language?: string;

  /** datatype is the optional datatype IRI for Literal terms. */
  datatype?: string;

  /**
   * direction is the optional base direction of a language-tagged Literal
   * (RDF 1.2 `"x"@en--rtl`). Terms stored without it read as plain
   * language-tagged literals.
   */
  direction?: TextDirection;
}

/**
 * toTextDirection narrows a stored direction value, returning undefined for
 * anything other than "ltr" or "rtl" (including null and the empty string).
 */
export function toTextDirection(value: unknown): TextDirection | undefined {
  return value === "ltr" || value === "rtl" ? value : undefined;
}

/**
 * fromRdfjsTerm flattens an RDF/JS term into a backend-neutral Term.
 */
export function fromRdfjsTerm(rdfjsTerm: rdfjs.Term): Term {
  if (rdfjsTerm.termType === "Literal") {
    const literalTerm = rdfjsTerm as rdfjs.Literal;
    return {
      termType: rdfjsTerm.termType,
      value: rdfjsTerm.value,
      language: literalTerm.language || undefined,
      datatype: literalTerm.datatype?.value || undefined,
      direction: toTextDirection(literalTerm.direction),
    };
  }

  return {
    termType: rdfjsTerm.termType,
    value: rdfjsTerm.value,
  };
}

/**
 * toRdfjsTerm reconstitutes an RDF/JS term from a backend-neutral Term.
 */
export function toRdfjsTerm(storedTerm: Term): rdfjs.Term {
  switch (storedTerm.termType) {
    case "NamedNode":
      return namedNode(storedTerm.value);
    case "BlankNode":
      return blankNode(storedTerm.value);
    case "Literal": {
      if (storedTerm.language && storedTerm.language.trim().length > 0) {
        const direction = toTextDirection(storedTerm.direction);
        return direction
          ? literal(storedTerm.value, {
              language: storedTerm.language,
              direction,
            })
          : literal(storedTerm.value, storedTerm.language);
      }
      if (storedTerm.datatype && storedTerm.datatype !== XSD_STRING) {
        return literal(storedTerm.value, namedNode(storedTerm.datatype));
      }
      return literal(storedTerm.value);
    }
    case "DefaultGraph":
      return defaultGraph();
    default:
      throw new Error(`Unsupported term type: ${storedTerm.termType}`);
  }
}
