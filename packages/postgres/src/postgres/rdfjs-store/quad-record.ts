import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import {
  escapeNul,
  hasNul,
  storageKey,
  unescapeNul,
} from "@/postgres/term/nul-escape.ts";

/**
 * Lossless, JSON-serializable term encoding — the same scheme
 * `@wazootech/worlds-sqlite` and `@wazootech/worlds-indexeddb` use. Every term is reconstructed
 * exactly: literal language, direction, and datatype are preserved, and
 * RDF-star triple terms (including nested ones) round-trip structurally.
 * Stored as a JSONB `payload` column; the four term-key columns are the
 * indexed representation.
 */
export type TermRecord =
  | ({ t: "N" } & TermValue) // NamedNode
  | ({ t: "B" } & TermValue) // BlankNode
  | ({ t: "V" } & TermValue) // Variable
  | { t: "D" } // DefaultGraph
  | ({ t: "L"; lang: string; dir: string; dt: string } & TermValue) // Literal
  | { t: "Q"; s: TermRecord; p: TermRecord; o: TermRecord }; // RDF-star triple term

/**
 * TermValue is a term's value: `v` as it is, or, when the value holds U+0000
 * (which JSONB can't store), `x` escaped by escapeNul. Rows written before
 * U+0000 support always use `v`, and SQL that reads `v` sees ordinary values
 * unchanged.
 */
export type TermValue = { v: string } | { x: string };

/** toTermValue stores value as `v`, or escaped as `x` when it holds U+0000. */
function toTermValue(value: string): TermValue {
  return hasNul(value) ? { x: escapeNul(value) } : { v: value };
}

/** fromTermValue reads a value stored by toTermValue. */
function fromTermValue(value: TermValue): string {
  return "x" in value ? unescapeNul(value.x) : value.v;
}

export type QuadRecord = {
  s: TermRecord;
  p: TermRecord;
  o: TermRecord;
  g: TermRecord;
};

export function toTermRecord(term: rdfjs.Term): TermRecord {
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
      return {
        t: "L",
        ...toTermValue(term.value),
        lang: term.language,
        dir: term.direction ?? "",
        dt: term.datatype.value,
      };
    case "Quad":
      return {
        t: "Q",
        s: toTermRecord(term.subject),
        p: toTermRecord(term.predicate),
        o: toTermRecord(term.object),
      };
  }
}

export function fromTermRecord(rec: TermRecord): rdfjs.Term {
  switch (rec.t) {
    case "N":
      return DataFactory.namedNode(fromTermValue(rec));
    case "B":
      return DataFactory.blankNode(fromTermValue(rec));
    case "V":
      return DataFactory.variable(fromTermValue(rec));
    case "D":
      return DataFactory.defaultGraph();
    case "L": {
      const value = fromTermValue(rec);
      // Reconstruct the literal with its datatype; language-tagged strings
      // carry their language (and optional direction for RDF 1.2).
      if (rec.lang) {
        return rec.dir
          ? DataFactory.literal(value, {
              language: rec.lang,
              direction: rec.dir as "ltr" | "rtl",
            })
          : DataFactory.literal(value, rec.lang);
      }
      return DataFactory.literal(value, DataFactory.namedNode(rec.dt));
    }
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

export function toQuadRecord(quad: rdfjs.Quad): QuadRecord {
  return {
    s: toTermRecord(quad.subject),
    p: toTermRecord(quad.predicate),
    o: toTermRecord(quad.object),
    g: toTermRecord(quad.graph),
  };
}

export function fromQuadRecord(rec: QuadRecord): rdfjs.Quad {
  // Reconstructed positions may be any term (RDF 1.2 quoted triples allow
  // literal subjects); the engine's position types are narrower, so cast.
  return DataFactory.quad(
    fromTermRecord(rec.s) as rdfjs.Quad_Subject,
    fromTermRecord(rec.p) as rdfjs.Quad_Predicate,
    fromTermRecord(rec.o) as rdfjs.Quad_Object,
    fromTermRecord(rec.g) as rdfjs.Quad_Graph,
  );
}

/** The row shape stored in the worlds_quads table. */
export interface QuadRow {
  skey: string;
  pkey: string;
  okey: string;
  gkey: string;
  /** JSONB payload — a parsed object from postgres.js/PGlite, or a string. */
  payload: string | QuadRecord;
}

export function toQuadRow(quad: rdfjs.Quad): QuadRow {
  return {
    skey: storageKey(quad.subject),
    pkey: storageKey(quad.predicate),
    okey: storageKey(quad.object),
    gkey: storageKey(quad.graph),
    payload: JSON.stringify(toQuadRecord(quad)),
  };
}

export function fromQuadRow(row: Pick<QuadRow, "payload">): rdfjs.Quad {
  // Drivers differ: postgres.js and PGlite both parse JSONB columns into JS
  // objects by default; string payloads (e.g. batch json_to_recordset
  // round-trips) are parsed here.
  const rec: QuadRecord =
    typeof row.payload === "string"
      ? JSON.parse(row.payload)
      : (row.payload as unknown as QuadRecord);
  return fromQuadRecord(rec);
}
