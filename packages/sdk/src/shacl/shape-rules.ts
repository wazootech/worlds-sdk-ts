import type * as rdfjs from "@rdfjs/types";

/** ShapeRule says what one SHACL property may hold. */
export interface ShapeRule {
  /** single means a node may have this property once at most. */
  single?: boolean;

  /** needsPath means the property only works on a shape with an `sh:path`. */
  needsPath?: boolean;

  /** accepts checks one value, and expected describes what it accepts. */
  accepts?: (value: rdfjs.Term) => boolean;
  expected?: string;
}

const isIri = (value: rdfjs.Term) => value.termType === "NamedNode";
const isLiteral = (value: rdfjs.Term) => value.termType === "Literal";
const iri: ShapeRule = { accepts: isIri, expected: "an IRI" };
const text: ShapeRule = { accepts: isLiteral, expected: "a literal" };
const anything: ShapeRule = {};
const list: ShapeRule = { single: true };

const count: ShapeRule = {
  single: true,
  accepts: (value) => isLiteral(value) && /^\d+$/.test(value.value),
  expected: "a whole number",
};

const flag: ShapeRule = {
  single: true,
  accepts: (value) =>
    isLiteral(value) && ["true", "false"].includes(value.value),
  expected: "true or false",
};

/** oneOf accepts the named SHACL terms only. */
function oneOf(...names: string[]): ShapeRule {
  return {
    single: true,
    accepts: (value) => isIri(value) && names.includes(localName(value.value)),
    expected: names.map((name) => `sh:${name}`).join(" or "),
  };
}

/** localName is the part of a SHACL IRI after its namespace. */
export function localName(name: string): string {
  return name.slice(name.indexOf("#") + 1);
}

/** SHAPE_RULES lists every SHACL property that Worlds accepts in a shapes graph. */
export const SHAPE_RULES: Record<string, ShapeRule | undefined> = {
  // Targets
  targetClass: iri,
  targetNode: anything,
  targetSubjectsOf: iri,
  targetObjectsOf: iri,

  // Structure
  path: { single: true },
  inversePath: { single: true },
  alternativePath: list,
  zeroOrOnePath: { single: true },
  property: anything,
  node: anything,
  not: anything,
  and: anything,
  or: anything,
  xone: anything,
  qualifiedValueShape: { single: true, needsPath: true },
  deactivated: flag,
  severity: oneOf("Violation", "Warning", "Info"),

  // Constraints
  class: iri,
  closed: flag,
  datatype: { ...iri, single: true },
  disjoint: iri,
  equals: iri,
  flags: { ...text, single: true },
  hasValue: anything,
  ignoredProperties: list,
  in: list,
  languageIn: list,
  lessThan: { ...iri, needsPath: true },
  lessThanOrEquals: { ...iri, needsPath: true },
  maxCount: { ...count, needsPath: true },
  maxExclusive: { ...text, single: true },
  maxInclusive: { ...text, single: true },
  maxLength: count,
  minCount: { ...count, needsPath: true },
  minExclusive: { ...text, single: true },
  minInclusive: { ...text, single: true },
  minLength: count,
  nodeKind: oneOf(
    "IRI",
    "BlankNode",
    "Literal",
    "BlankNodeOrIRI",
    "BlankNodeOrLiteral",
    "IRIOrLiteral",
  ),
  pattern: { ...text, single: true },
  qualifiedMaxCount: { ...count, needsPath: true },
  qualifiedMinCount: { ...count, needsPath: true },
  qualifiedValueShapesDisjoint: { ...flag, needsPath: true },
  uniqueLang: { ...flag, needsPath: true },

  // Text for people and forms, which checking ignores
  message: text,
  name: text,
  description: text,
  order: anything,
  group: anything,
  defaultValue: anything,
  declare: anything,
  prefix: anything,
  namespace: anything,
};

/** SHAPE_TYPES are the SHACL classes a node in a shapes graph may have. */
export const SHAPE_TYPES = [
  "NodeShape",
  "PropertyShape",
  "PropertyGroup",
  "PrefixDeclaration",
];
