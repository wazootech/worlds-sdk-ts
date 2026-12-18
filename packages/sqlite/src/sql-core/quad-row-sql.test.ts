import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { encodeTripleTerm } from "@wazootech/worlds-sdk/quad-store";
import {
  buildQuadRowCountQuery,
  buildQuadRowMatchQuery,
  buildQuadRowPatternWhere,
  type QuadRowColumns,
  type QuadRowPattern,
} from "./quad-row-sql.ts";

const { literal, namedNode, quad } = DataFactory;

const columns: QuadRowColumns = { id: "qid", direction: "o_dir", select: "*" };

const any: QuadRowPattern = {
  subject: null,
  predicate: null,
  object: null,
  graph: null,
};

function objectWhere(object: QuadRowPattern["object"]) {
  return buildQuadRowPatternWhere({ ...any, object }, columns);
}

test("buildQuadRowPatternWhere - a language literal matches only its own direction", () => {
  assertEquals(objectWhere(literal("x", "ar")), {
    conditions: [
      "o = ?",
      "o_type = ?",
      "o_lang = ?",
      "o_dir IS ?",
      "(o_datatype IS NULL OR o_datatype = '' OR o_datatype = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString')",
    ],
    args: ["x", "Literal", "ar", null],
  });
  const rtl = objectWhere(literal("x", { language: "ar", direction: "rtl" }));
  assertEquals(rtl.conditions.slice(2, 4), ["o_lang = ?", "o_dir IS ?"]);
  assertEquals(rtl.args.slice(0, 4), ["x", "Literal", "ar", "rtl"]);
});

test("buildQuadRowPatternWhere - xsd:string also matches a stored empty or NULL datatype", () => {
  assertEquals(
    objectWhere(literal("x")).conditions[2],
    "(o_datatype IS NULL OR o_datatype = '' OR o_datatype = 'http://www.w3.org/2001/XMLSchema#string')",
  );
  const integer = objectWhere(
    literal("1", namedNode("http://www.w3.org/2001/XMLSchema#integer")),
  );
  assertEquals(integer.conditions[2], "o_datatype = ?");
  assertEquals(integer.args[2], "http://www.w3.org/2001/XMLSchema#integer");
});

test("buildQuadRowPatternWhere - binds a triple term as its encoded text, in s, o, p, g order", () => {
  const triple = quad(
    namedNode("urn:a"),
    namedNode("urn:b"),
    namedNode("urn:c"),
  );
  const where = buildQuadRowPatternWhere(
    {
      subject: namedNode("urn:s"),
      predicate: namedNode("urn:p"),
      object: triple,
      graph: namedNode("urn:g"),
    },
    columns,
  );
  assertEquals(where.conditions, [
    "s = ?",
    "s_type = ?",
    "o = ?",
    "o_type = ?",
    "p = ?",
    "g = ?",
    "g_type = ?",
  ]);
  assertEquals(where.args, [
    "urn:s",
    "NamedNode",
    encodeTripleTerm(triple),
    "Quad",
    "urn:p",
    "urn:g",
    "NamedNode",
  ]);
});

test("buildQuadRowMatchQuery - pages by the id column after the scope", () => {
  const scope = { conditions: ["world_id = ?"], args: ["w"] };
  const query = buildQuadRowMatchQuery(
    { ...any, predicate: namedNode("urn:p") },
    columns,
    { afterQuadId: "q1", limit: 2.7 },
    scope,
  );
  assertEquals(
    query.sql,
    "SELECT * FROM quads WHERE p = ? AND world_id = ? AND qid > ? ORDER BY qid ASC LIMIT ?",
  );
  assertEquals(query.args, ["urn:p", "w", "q1", "2"]);
  assertEquals(scope.args, ["w"]);
  assertEquals(
    buildQuadRowMatchQuery(any, columns).sql,
    "SELECT * FROM quads ORDER BY qid ASC",
  );
});

test("buildQuadRowCountQuery - counts within the scope", () => {
  assertEquals(buildQuadRowCountQuery(any, columns), {
    sql: "SELECT COUNT(*) AS count FROM quads",
    args: [],
  });
  assertEquals(
    buildQuadRowCountQuery(any, columns, {
      conditions: ["world_id = ?"],
      args: ["w"],
    }),
    {
      sql: "SELECT COUNT(*) AS count FROM quads WHERE world_id = ?",
      args: ["w"],
    },
  );
});
