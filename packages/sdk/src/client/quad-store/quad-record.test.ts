import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import {
  fromQuadRecord,
  type QuadRecord,
  toQuadRecord,
} from "./quad-record.ts";

const { namedNode, blankNode, literal, defaultGraph, quad } = DataFactory;
const ex = (s: string) => namedNode(`http://example.org/${s}`);
const XSD_INTEGER = namedNode("http://www.w3.org/2001/XMLSchema#integer");

/** roundTrip encodes a quad as JSON text and decodes it back. */
function roundTrip(q: rdfjs.Quad): rdfjs.Quad {
  return fromQuadRecord(JSON.parse(JSON.stringify(toQuadRecord(q))));
}

const quads: rdfjs.Quad[] = [
  quad(ex("s"), ex("p"), literal("plain")),
  quad(blankNode("b"), ex("p"), literal("42", XSD_INTEGER), ex("g")),
  quad(ex("s"), ex("p"), literal("hola", "es")),
  quad(ex("s"), ex("p"), literal("x", { language: "ar", direction: "rtl" })),
  quad(ex("s"), ex("p"), literal("a\u0000b%00%")),
  quad(namedNode("http://example.org/a\u0000|\\"), ex("p"), literal("a|b\\")),
  quad(ex("s"), ex("p"), quad(ex("a"), ex("b"), literal("c\u0000"))),
];

test("toQuadRecord and fromQuadRecord round-trip every term shape", () => {
  for (const q of quads) {
    expect(roundTrip(q).equals(q)).toBe(true);
  }
  expect(roundTrip(quads[0]!).graph.equals(defaultGraph())).toBe(true);
});

test("toQuadRecord keeps U+0000 out of the record", () => {
  const json = JSON.stringify(toQuadRecord(quads[4]!));
  expect(json.includes("\\u0000")).toBe(false);
  expect(toQuadRecord(quads[0]!).o).toEqual({
    t: "L",
    v: "plain",
    lang: "",
    dt: "http://www.w3.org/2001/XMLSchema#string",
  });
});

test("fromQuadRecord reads records with dir written as an empty string", () => {
  const rec = {
    s: { t: "N", v: "http://example.org/s" },
    p: { t: "N", v: "http://example.org/p" },
    o: { t: "L", v: "hola", lang: "es", dir: "", dt: "" },
    g: { t: "D" },
  } as QuadRecord;
  expect(fromQuadRecord(rec).equals(quads[2]!)).toBe(true);
});

test("fromQuadRecord reads records that hold U+0000 as is", () => {
  // Older sqlite and indexeddb payloads wrote the value unescaped, as `v`.
  const old = JSON.stringify({
    s: { t: "N", v: "http://example.org/s" },
    p: { t: "N", v: "http://example.org/p" },
    o: { t: "L", v: "a\u0000b%00%", lang: "", dt: XSD_INTEGER.value },
    g: { t: "D" },
  });
  const expected = quad(ex("s"), ex("p"), literal("a\u0000b%00%", XSD_INTEGER));
  expect(fromQuadRecord(JSON.parse(old)).equals(expected)).toBe(true);
});
