import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { type TextDirection, toTextDirection } from "./text-direction.ts";

/**
 * TermValue is a term's value: `v` as it is, or `x` when it holds U+0000,
 * with `%` and U+0000 percent-escaped. Postgres `jsonb` can't store U+0000,
 * and every store writes the same records, so the escape applies everywhere.
 */
type TermValue = { v: string } | { x: string };

/**
 * LiteralRecord encodes a literal. `dir` is written only for a directional
 * literal; records that hold `dir: ""` (older idb and postgres rows) read the
 * same as records without it.
 */
type LiteralRecord = {
  t: "L";
  lang: string;
  dir?: TextDirection | "";
  dt: string;
} & TermValue;

/**
 * TermRecord is the lossless JSON record of one RDF term that every durable
 * store keeps in its quad payload. Literal language, direction and datatype
 * round-trip exactly, and so do RDF-star triple terms, nested ones included.
 */
export type TermRecord =
  | ({ t: "N" } & TermValue) // NamedNode
  | ({ t: "B" } & TermValue) // BlankNode
  | ({ t: "V" } & TermValue) // Variable
  | { t: "D" } // DefaultGraph
  | LiteralRecord
  | { t: "Q"; s: TermRecord; p: TermRecord; o: TermRecord }; // Triple term

/** QuadRecord is the lossless JSON record of a quad: one TermRecord per position. */
export interface QuadRecord {
  s: TermRecord;
  p: TermRecord;
  o: TermRecord;
  g: TermRecord;
}

/** NUL is U+0000, which TermValue escapes. */
const NUL = "\u0000";

/** toTermValue stores value as `v`, or escaped as `x` when it holds U+0000. */
function toTermValue(value: string): TermValue {
  if (!value.includes(NUL)) return { v: value };
  return { x: value.replaceAll("%", "%25").replaceAll(NUL, "%00") };
}

/** fromTermValue reads a value stored by toTermValue. */
function fromTermValue(value: TermValue): string {
  if (!("x" in value)) return value.v;
  return value.x.replace(/%(25|00)/g, (_match, code: string) =>
    code === "25" ? "%" : NUL,
  );
}

/** toLiteralRecord encodes a literal, with `dir` only when it has one. */
function toLiteralRecord(term: rdfjs.Literal): LiteralRecord {
  const direction = toTextDirection(term.direction);
  return {
    t: "L",
    ...toTermValue(term.value),
    lang: term.language,
    ...(direction ? { dir: direction } : {}),
    dt: term.datatype.value,
  };
}

/** toTermRecord encodes one RDF/JS term. */
function toTermRecord(term: rdfjs.Term): TermRecord {
  switch (term.termType) {
    case "NamedNode":
      return { t: "N", ...toTermValue(term.value) };
    case "BlankNode":
      return { t: "B", ...toTermValue(term.value) };
    case "Variable":
      return { t: "V", ...toTermValue(term.value) };
    case "DefaultGraph":
      return { t: "D" };
    case "Literal":
      return toLiteralRecord(term);
    case "Quad":
      return {
        t: "Q",
        s: toTermRecord(term.subject),
        p: toTermRecord(term.predicate),
        o: toTermRecord(term.object),
      };
  }
}

/** fromLiteralRecord decodes a literal record. */
function fromLiteralRecord(rec: LiteralRecord): rdfjs.Literal {
  const value = fromTermValue(rec);
  if (!rec.lang) {
    return DataFactory.literal(value, DataFactory.namedNode(rec.dt));
  }
  const direction = toTextDirection(rec.dir);
  return direction
    ? DataFactory.literal(value, { language: rec.lang, direction })
    : DataFactory.literal(value, rec.lang);
}

/** fromTermRecord decodes a record written by toTermRecord. */
function fromTermRecord(rec: TermRecord): rdfjs.Term {
  switch (rec.t) {
    case "N":
      return DataFactory.namedNode(fromTermValue(rec));
    case "B":
      return DataFactory.blankNode(fromTermValue(rec));
    case "V":
      return DataFactory.variable(fromTermValue(rec));
    case "D":
      return DataFactory.defaultGraph();
    case "L":
      return fromLiteralRecord(rec);
    case "Q":
      return quadOf(rec.s, rec.p, rec.o);
  }
}

/**
 * quadOf builds a quad from records. RDF 1.2 triple terms allow any term in
 * any position (literal subjects included), and the engine's position types
 * are narrower, so the casts are sound.
 */
function quadOf(
  s: TermRecord,
  p: TermRecord,
  o: TermRecord,
  g?: TermRecord,
): rdfjs.Quad {
  return DataFactory.quad(
    fromTermRecord(s) as rdfjs.Quad_Subject,
    fromTermRecord(p) as rdfjs.Quad_Predicate,
    fromTermRecord(o) as rdfjs.Quad_Object,
    (g ? fromTermRecord(g) : undefined) as rdfjs.Quad_Graph,
  );
}

/** toQuadRecord encodes a quad as its lossless record. */
export function toQuadRecord(quad: rdfjs.Quad): QuadRecord {
  return {
    s: toTermRecord(quad.subject),
    p: toTermRecord(quad.predicate),
    o: toTermRecord(quad.object),
    g: toTermRecord(quad.graph),
  };
}

/** fromQuadRecord decodes a record written by toQuadRecord. */
export function fromQuadRecord(rec: QuadRecord): rdfjs.Quad {
  return quadOf(rec.s, rec.p, rec.o, rec.g);
}
