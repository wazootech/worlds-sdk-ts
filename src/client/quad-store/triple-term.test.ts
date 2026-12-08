import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { decodeTripleTerm, encodeTripleTerm } from "./triple-term.ts";

const { blankNode, literal, namedNode, quad } = DataFactory;

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** PinnedEncoding is a triple term and the exact text worlds-libsql stores for it. */
interface PinnedEncoding {
  /** term is the triple term. */
  term: rdfjs.Quad;
  /** text is the `o` column value worlds-libsql's encodeTripleTerm wrote. */
  text: string;
}

// Captured from worlds-libsql's src/libsql/triple-term.ts (#94). Rows those
// adapters already stored must read back unchanged, byte for byte.
const pinned: PinnedEncoding[] = [
  {
    term: quad(
      namedNode("urn:alice"),
      namedNode("urn:likes"),
      literal("tea", { language: "en", direction: "rtl" }),
    ),
    text: '["T",["I","urn:alice"],["I","urn:likes"],["L","tea","en","rtl",""]]',
  },
  {
    term: quad(namedNode("urn:s"), namedNode("urn:p"), literal("x", "en")),
    text: '["T",["I","urn:s"],["I","urn:p"],["L","x","en","",""]]',
  },
  {
    term: quad(namedNode("urn:s"), namedNode("urn:p"), namedNode("urn:o")),
    text: '["T",["I","urn:s"],["I","urn:p"],["I","urn:o"]]',
  },
  {
    term: quad(
      blankNode("x"),
      namedNode("urn:p"),
      quad(namedNode("urn:a"), namedNode("urn:b"), literal('q"\n')),
    ),
    text: `["T",["B","x"],["I","urn:p"],["T",["I","urn:a"],["I","urn:b"],["L","q\\"\\n","","","${XSD_STRING}"]]]`,
  },
  {
    term: quad(
      blankNode("b1"),
      namedNode("urn:p"),
      quad(
        namedNode("urn:s"),
        namedNode("urn:q>"),
        literal('a\\b"c\u0000\r\né', namedNode("urn:dt")),
      ),
    ),
    text: '["T",["B","b1"],["I","urn:p"],["T",["I","urn:s"],["I","urn:q>"],["L","a\\\\b\\"c\\u0000\\r\\né","","","urn:dt"]]]',
  },
];

test("encodeTripleTerm writes the same text as worlds-libsql", () => {
  for (const { term, text } of pinned) {
    expect(encodeTripleTerm(term)).toBe(text);
    expect(decodeTripleTerm(text).equals(term)).toBe(true);
  }
});

test("decodeTripleTerm keeps a nested literal's direction", () => {
  const object = decodeTripleTerm(pinned[0]!.text).object as rdfjs.Literal;
  expect(object.direction).toBe("rtl");
  expect(object.language).toBe("en");
});

test("decodeTripleTerm rejects text that is not a triple term", () => {
  expect(() => decodeTripleTerm('["I","urn:not-a-triple"]')).toThrow();
  expect(() => decodeTripleTerm('["X","urn:a"]')).toThrow();
  expect(() =>
    decodeTripleTerm('["T",["X","urn:a"],["I","urn:p"],["I","urn:o"]]'),
  ).toThrow("unknown stored triple term part");
});

test("decodeTripleTerm ignores a direction stored without a language", () => {
  const text = '["T",["I","urn:s"],["I","urn:p"],["L","x","","rtl","urn:dt"]]';
  const object = decodeTripleTerm(text).object;
  expect(object.equals(literal("x", namedNode("urn:dt")))).toBe(true);
});

test("encodeTripleTerm rejects a term a triple term cannot hold", () => {
  const withVariable = quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    DataFactory.variable("o"),
  );
  expect(() => encodeTripleTerm(withVariable)).toThrow(
    "cannot store a Variable in a triple term",
  );
});

test("encodeTripleTerm rejects a triple term with a graph", () => {
  const inGraph = quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    namedNode("urn:o"),
    namedNode("urn:g"),
  );
  expect(() => encodeTripleTerm(inGraph)).toThrow();
});
