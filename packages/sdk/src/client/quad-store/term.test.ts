import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad } from "./hash-quad.ts";
import { fromRdfjsQuad, toRdfjsQuad } from "./quad.ts";
import { quadFromRow } from "./quad-row-reader.ts";
import { fromRdfjsTerm, toRdfjsTerm } from "./term.ts";

const { blankNode, namedNode, literal, quad } = DataFactory;

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";
const rtl = literal("x", { language: "en", direction: "rtl" });

test("fromRdfjsTerm keeps a literal's text direction", () => {
  expect(fromRdfjsTerm(rtl)).toStrictEqual({
    termType: "Literal",
    value: "x",
    language: "en",
    direction: "rtl",
    datatype: RDF + "dirLangString",
  });
  // a literal without a direction stores none
  expect(fromRdfjsTerm(literal("x", "en")).direction).toBeUndefined();
});

test("toRdfjsTerm rebuilds a directional literal", () => {
  for (const direction of ["ltr", "rtl"] as const) {
    const original = literal("x", { language: "en", direction });
    const roundTripped = toRdfjsTerm(fromRdfjsTerm(original)) as rdfjs.Literal;
    expect(roundTripped.equals(original)).toBe(true);
    expect(roundTripped.direction).toBe(direction);
    expect(roundTripped.datatype.value).toBe(RDF + "dirLangString");
  }
});

test("toRdfjsTerm reads a stored term without a direction as before", () => {
  const plain = toRdfjsTerm({
    termType: "Literal",
    value: "x",
    language: "en",
  }) as rdfjs.Literal;
  expect(plain.equals(literal("x", "en"))).toBe(true);
  expect(plain.direction || undefined).toBeUndefined();
  // a direction without a language is not a directional literal
  const typed = toRdfjsTerm({
    termType: "Literal",
    value: "x",
    direction: "rtl",
  }) as rdfjs.Literal;
  expect(typed.equals(literal("x"))).toBe(true);
});

test("fromRdfjsQuad and toRdfjsQuad keep direction, so the hash survives", () => {
  const original = quad(namedNode("urn:s"), namedNode("urn:p"), rtl);
  const roundTripped = toRdfjsQuad(fromRdfjsQuad(original));
  expect(roundTripped.equals(original)).toBe(true);
  expect(hashQuad(roundTripped)).toStrictEqual(hashQuad(original));
  // the two directions and the plain literal stay three different quads
  const ltr = literal("x", { language: "en", direction: "ltr" });
  const ids = [rtl, ltr, literal("x", "en")].map((object) =>
    hashQuad(
      toRdfjsQuad(
        fromRdfjsQuad(quad(namedNode("urn:s"), namedNode("urn:p"), object)),
      ),
    ),
  );
  expect(new Set(ids).size).toBe(3);
});

test("quadFromRow reads an object's direction column when present", () => {
  const row = {
    s: "urn:s",
    sType: "NamedNode",
    p: "urn:p",
    o: "x",
    oType: "Literal",
    oDatatype: RDF + "dirLangString",
    oLang: "en",
    g: "",
    gType: "DefaultGraph",
  };
  const withDirection = quadFromRow({ ...row, oDir: "rtl" });
  expect(withDirection.object.equals(rtl)).toBe(true);
  // rows from tables without the column read as before
  const withoutDirection = quadFromRow({ ...row, oDatatype: null });
  expect(withoutDirection.object.equals(literal("x", "en"))).toBe(true);
  // an unknown stored direction is not passed on
  const unknown = quadFromRow({ ...row, oDatatype: null, oDir: "up" });
  expect(unknown.object.equals(literal("x", "en"))).toBe(true);
});

// The object `<<( _:x <urn:p> <<( <urn:a> <urn:b> "q\"\n" )>> )>>` and the
// text worlds-libsql (#94) and worlds-cloudflare (#147) store for it.
const nested = quad(
  blankNode("x"),
  namedNode("urn:p"),
  quad(namedNode("urn:a"), namedNode("urn:b"), literal('q"\n')),
);
const nestedText = `["T",["B","x"],["I","urn:p"],["T",["I","urn:a"],["I","urn:b"],["L","q\\"\\n","","","${XSD_STRING}"]]]`;

test("fromRdfjsTerm and toRdfjsTerm keep a nested triple term", () => {
  expect(fromRdfjsTerm(nested)).toStrictEqual({
    termType: "Quad",
    value: nestedText,
  });
  expect(toRdfjsTerm(fromRdfjsTerm(nested)).equals(nested)).toBe(true);
});

test("a quad whose object is a triple term round-trips", () => {
  const original = quad(namedNode("urn:bob"), namedNode("urn:saw"), nested);
  expect(toRdfjsQuad(fromRdfjsQuad(original)).equals(original)).toBe(true);
  const fromRow = quadFromRow({
    s: "urn:bob",
    sType: "NamedNode",
    p: "urn:saw",
    o: nestedText,
    oType: "Quad",
    oDatatype: null,
    oLang: null,
    g: "",
    gType: "DefaultGraph",
  });
  expect(fromRow.equals(original)).toBe(true);
});
