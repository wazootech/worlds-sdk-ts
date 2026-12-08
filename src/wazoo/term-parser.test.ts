import { expect, test } from "bun:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { parseNQuadsTerm } from "./term-parser.ts";

const { namedNode, blankNode, literal } = DataFactory;
const XSD = "http://www.w3.org/2001/XMLSchema#";

const cases: [string, ReturnType<typeof literal>][] = [
  ['"hello"', literal("hello")],
  ['"bonjour"@fr', literal("bonjour", "fr")],
  ['"hi"@en-US', literal("hi", "en-US")],
  ['"x"@ar--rtl', literal("x", { language: "ar", direction: "rtl" })],
  ['"5"^^<' + XSD + "integer>", literal("5", namedNode(XSD + "integer"))],
  ['"a\\"b"', literal('a"b')],
  ['"say \\"hi\\""@en', literal('say "hi"', "en")],
  ['"back\\\\slash"', literal("back\\slash")],
  ['"line\\nbreak\\ttab\\r"', literal("line\nbreak\ttab\r")],
  ['"\\u00E9\\U0001F600"', literal("é\u{1F600}")],
  ['"\\b\\f\\\'"', literal("\b\f'")],
  ['"ends with \\\\"', literal("ends with \\")],
  ['"\\U0010FFFF"', literal("\u{10FFFF}")],
  ['"\\U00110000"', literal("\\U00110000")],
];

for (const [input, expected] of cases) {
  test(`parseNQuadsTerm reads ${input}`, () => {
    const term = parseNQuadsTerm(input);
    expect(term.equals(expected)).toBe(true);
    expect(expected.equals(term)).toBe(true);
  });
}

test("parseNQuadsTerm gives a language literal rdf:langString", () => {
  const term = parseNQuadsTerm('"bonjour"@fr');
  expect(term.termType === "Literal" && term.datatype.value).toBe(
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString",
  );
});

test("parseNQuadsTerm reads IRIs and blank nodes", () => {
  expect(
    parseNQuadsTerm("http://example.com/s").equals(
      namedNode("http://example.com/s"),
    ),
  ).toBe(true);
  expect(parseNQuadsTerm("_:b0").equals(blankNode("b0"))).toBe(true);
});
