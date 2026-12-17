/**
 * The quads table's lossless JSON payload format: what SqliteStore and the
 * L2 commit path write to the `payload` column and read back from it.
 *
 * Literal language, base direction (RDF 1.2 `"x"@en--rtl`) and datatype are
 * preserved exactly, RDF-star triple terms included. The `dir` field was
 * added after the first release; it is optional and written only for
 * directional literals, so payloads written before it read as they always
 * did and no table migration is needed.
 */
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";

/** LiteralDirection is the base direction of an RDF 1.2 literal. */
type LiteralDirection = "ltr" | "rtl";

/** LiteralRecord encodes a literal; dir is absent unless it has a direction. */
type LiteralRecord = {
  t: "L";
  v: string;
  lang: string;
  dir?: LiteralDirection;
  dt: string;
};

/** Lossless, JSON-serializable term encoding (kept private to this module). */
type TermRecord =
  | { t: "N"; v: string } // NamedNode
  | { t: "B"; v: string } // BlankNode
  | { t: "V"; v: string } // Variable
  | { t: "D" } // DefaultGraph
  | LiteralRecord
  | { t: "Q"; s: TermRecord; p: TermRecord; o: TermRecord }; // RDF-star triple term

type QuadRecord = {
  s: TermRecord;
  p: TermRecord;
  o: TermRecord;
  g: TermRecord;
};

function toLiteralRecord(term: rdfjs.Literal): LiteralRecord {
  const rec: LiteralRecord = {
    t: "L",
    v: term.value,
    lang: term.language,
    dt: term.datatype.value,
  };
  if (term.direction) rec.dir = term.direction;
  return rec;
}

function toTermRecord(term: rdfjs.Term): TermRecord {
  switch (term.termType) {
    case "NamedNode":
      return { t: "N", v: term.value };
    case "BlankNode":
      return { t: "B", v: term.value };
    case "Variable":
      return { t: "V", v: term.value };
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

function fromTermRecord(rec: TermRecord): rdfjs.Term {
  switch (rec.t) {
    case "N":
      return DataFactory.namedNode(rec.v);
    case "B":
      return DataFactory.blankNode(rec.v);
    case "V":
      return DataFactory.variable(rec.v);
    case "D":
      return DataFactory.defaultGraph();
    case "L":
      if (!rec.lang) {
        return DataFactory.literal(rec.v, DataFactory.namedNode(rec.dt));
      }
      return rec.dir
        ? DataFactory.literal(rec.v, { language: rec.lang, direction: rec.dir })
        : DataFactory.literal(rec.v, rec.lang);
    case "Q":
      // The engine's quad() types are strict about positions, but RDF 1.2
      // triple terms allow any term in any position (literal subjects
      // included) — cast to the position types, which is always sound here.
      return DataFactory.quad(
        fromTermRecord(rec.s) as rdfjs.Quad_Subject,
        fromTermRecord(rec.p) as rdfjs.Quad_Predicate,
        fromTermRecord(rec.o) as rdfjs.Quad_Object,
      );
  }
}

/**
 * quadToPayloadJson serializes a quad to the store's lossless JSON payload
 * format. Both SqliteStore and the L2 commit path (the sqlite commit dialect)
 * write rows with it, so they share one encoding.
 */
export function quadToPayloadJson(quad: rdfjs.Quad): string {
  const rec: QuadRecord = {
    s: toTermRecord(quad.subject),
    p: toTermRecord(quad.predicate),
    o: toTermRecord(quad.object),
    g: toTermRecord(quad.graph),
  };
  return JSON.stringify(rec);
}

/**
 * quadFromPayloadJson reconstructs a quad from the store's lossless JSON
 * payload format, including payloads written before `dir` existed.
 */
export function quadFromPayloadJson(payload: string): rdfjs.Quad {
  const rec = JSON.parse(payload) as QuadRecord;
  // Reconstructed positions may be any term (RDF 1.2 quoted triples allow
  // literal subjects); the engine's position types are narrower, so cast.
  return DataFactory.quad(
    fromTermRecord(rec.s) as rdfjs.Quad_Subject,
    fromTermRecord(rec.p) as rdfjs.Quad_Predicate,
    fromTermRecord(rec.o) as rdfjs.Quad_Object,
    fromTermRecord(rec.g) as rdfjs.Quad_Graph,
  );
}
