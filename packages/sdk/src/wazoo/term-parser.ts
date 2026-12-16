import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";

const { namedNode, blankNode, literal } = DataFactory;

/**
 * LITERAL_RE splits an N-Quads literal into its escaped lexical form and either
 * a datatype IRI or a language tag with an optional RDF 1.2 direction.
 */
const LITERAL_RE =
  /^"((?:[^"\\]|\\.)*)"(?:\^\^<([^>]*)>|@([a-zA-Z]+(?:-[a-zA-Z0-9]+)*)(?:--(ltr|rtl))?)?$/;

/** ESCAPE_RE matches an N-Quads ECHAR or UCHAR escape. */
const ESCAPE_RE = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|(.))/g;

const ECHAR: Record<string, string> = {
  t: "\t",
  b: "\b",
  n: "\n",
  r: "\r",
  f: "\f",
  '"': '"',
  "'": "'",
  "\\": "\\",
};

function decodeEscapes(text: string): string {
  return text.replace(
    ESCAPE_RE,
    (whole, u4?: string, u8?: string, char?: string) => {
      const code = parseInt(u4 ?? u8 ?? "", 16);
      if (code <= 0x10ffff) return String.fromCodePoint(code);
      return ECHAR[char ?? ""] ?? whole;
    },
  );
}

/**
 * parseNQuadsTerm converts an N-Quads-serialized string (IRI, blank node,
 * or literal) into an RDF/JS term. Used by the remote SPARQL engine when the
 * API returns N-Quads string values. It decodes escapes, and a language-tagged
 * literal gets rdf:langString (or rdf:dirLangString with a direction).
 */
export function parseNQuadsTerm(value: string): rdfjs.Term {
  if (value.startsWith("_:")) return blankNode(value.slice(2));
  const match = value.startsWith('"') ? LITERAL_RE.exec(value) : null;
  if (!match) return namedNode(value);
  const [, lexical, datatype, language, direction] = match;
  const text = decodeEscapes(lexical);
  if (language && (direction === "ltr" || direction === "rtl")) {
    return literal(text, { language, direction });
  }
  if (language) return literal(text, language);
  if (datatype) return literal(text, namedNode(decodeEscapes(datatype)));
  return literal(text);
}
