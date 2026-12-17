import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { quadKey } from "./quad-key.ts";

const { namedNode, literal, blankNode, quad } = DataFactory;
const s = namedNode("urn:s");
const p = namedNode("urn:p");
const withObject = (object: ReturnType<typeof literal>) => quad(s, p, object);

test("quadKey tells literals apart by direction", () => {
  const keys = new Set([
    quadKey(withObject(literal("x", "en"))),
    quadKey(withObject(literal("x", { language: "en", direction: "ltr" }))),
    quadKey(withObject(literal("x", { language: "en", direction: "rtl" }))),
  ]);
  assert.deepStrictEqual(keys.size, 3);
});

test("quadKey is the same for equal quads", () => {
  const object = () => literal("x", { language: "en", direction: "rtl" });
  assert.deepStrictEqual(
    quadKey(withObject(object())),
    quadKey(withObject(object())),
  );
});

test("quadKey tells literals apart by value, datatype and language", () => {
  const keys = new Set([
    quadKey(withObject(literal("x"))),
    quadKey(withObject(literal("y"))),
    quadKey(withObject(literal("x", namedNode("urn:dt")))),
    quadKey(withObject(literal("x", "fr"))),
  ]);
  assert.deepStrictEqual(keys.size, 4);
});

test("quadKey does not collide when a field holds a separator", () => {
  // These joined to the same text in the old `|`- and U+0000-separated keys.
  const a = literal("x", namedNode("http://a|b"));
  const b = literal("x|http://a", namedNode("b"));
  assert.notDeepStrictEqual(quadKey(withObject(a)), quadKey(withObject(b)));
  const c = literal("x", namedNode("urn:a\u0000en"));
  const d = literal("x\u0000urn:a", "en");
  assert.notDeepStrictEqual(quadKey(withObject(c)), quadKey(withObject(d)));
});

test("quadKey tells term types and graphs apart", () => {
  const keys = new Set([
    quadKey(quad(s, p, namedNode("urn:o"))),
    quadKey(quad(s, p, blankNode("urn:o"))),
    quadKey(quad(s, p, literal("urn:o"))),
    quadKey(quad(s, p, namedNode("urn:o"), namedNode("urn:g"))),
    quadKey(quad(s, p, namedNode("urn:o"), blankNode("urn:g"))),
    quadKey(quad(blankNode("urn:s"), p, namedNode("urn:o"))),
  ]);
  assert.deepStrictEqual(keys.size, 6);
});
