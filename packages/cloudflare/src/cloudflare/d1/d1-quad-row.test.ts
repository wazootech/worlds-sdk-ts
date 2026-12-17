import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { buildInsertRow, quadFromD1Row } from "./d1-quad-row.ts";
import { buildBulkInsertQuads } from "@/cloudflare/quad-store/d1-quad-insert-sql.ts";
import { buildD1QuadPatternWhereClause } from "@/cloudflare/quad-store/d1-quad-where-sql.ts";

const { namedNode, literal, quad } = DataFactory;
const rtl = literal("x", { language: "ar", direction: "rtl" });

function withObject(object: rdfjs.Quad_Object): rdfjs.Quad {
  return quad(namedNode("urn:a"), namedNode("urn:b"), object);
}

function whereFor(object: rdfjs.Term) {
  return buildD1QuadPatternWhereClause({
    subject: null,
    predicate: null,
    object,
    graph: null,
  });
}

test("a directional literal round-trips through a row", () => {
  const row = buildInsertRow(withObject(rtl), "id");
  assert.deepStrictEqual(row.o_direction, "rtl");
  assert.deepStrictEqual(row.o_lang, "ar");
  const read = quadFromD1Row({ ...row }).object as rdfjs.Literal;
  assert.deepStrictEqual(read.direction, "rtl");
  assert.deepStrictEqual(read.equals(rtl), true);
});

test("rows without a direction leave o_direction out", () => {
  for (const object of [literal("x", "ar"), literal("x"), namedNode("urn:o")]) {
    const row = buildInsertRow(withObject(object), "id");
    assert.deepStrictEqual("o_direction" in row, false);
    const [statement] = buildBulkInsertQuads([row]);
    assert.doesNotMatch(statement!.sql, /o_direction/);
    assert.deepStrictEqual(statement!.args.length, 10);
  }
});

test("a row with a direction writes o_direction last", () => {
  const row = buildInsertRow(withObject(rtl), "id");
  const [statement] = buildBulkInsertQuads([{ ...row, world_id: "w" }]);
  assert.match(
    statement!.sql,
    /, world_id, o_direction\) VALUES \(\?(, \?){11}\)$/,
  );
  assert.deepStrictEqual(statement!.args.slice(-2), ["w", "rtl"]);
});

test("a stored row reads its direction only with a language and a known direction", () => {
  const base = {
    s: "urn:a",
    s_type: "NamedNode",
    p: "urn:b",
    o: "x",
    o_type: "Literal",
    g: "",
    g_type: "DefaultGraph",
  };
  const ltr = quadFromD1Row({ ...base, o_lang: "ar", o_direction: "ltr" });
  assert.deepStrictEqual((ltr.object as rdfjs.Literal).direction, "ltr");
  for (const extra of [
    { o_lang: "ar", o_direction: null },
    { o_lang: "ar", o_direction: "up" },
    { o_lang: null, o_direction: "rtl" },
  ]) {
    const object = quadFromD1Row({ ...base, ...extra }).object as rdfjs.Literal;
    assert.deepStrictEqual(object.direction ?? "", "");
  }
});

test("matching a language literal tells directions apart", () => {
  const directional = whereFor(rtl);
  assert.deepStrictEqual(
    directional.conditions.includes("o_direction = ?"),
    true,
  );
  assert.deepStrictEqual(directional.args.includes("rtl"), true);
  const plain = whereFor(literal("x", "ar"));
  assert.deepStrictEqual(
    plain.conditions.includes("o_direction IS NULL"),
    true,
  );
  const untagged = whereFor(literal("x"));
  assert.deepStrictEqual(
    untagged.conditions.some((condition) => condition.includes("o_direction")),
    false,
  );
});
