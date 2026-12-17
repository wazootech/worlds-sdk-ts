import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIncludeExcludeFilterClauses } from "@wazootech/worlds-sqlite/sql-core";
import {
  LibsqlSearchQueryBuilder,
  sanitizeFtsQuery,
} from "./libsql-search-query-builder.ts";

test("sanitizeFtsQuery - strips common stopwords while preserving content words", () => {
  assert.deepStrictEqual(
    sanitizeFtsQuery("What is the capital of Aurelia?"),
    `"capital" "aurelia"`,
  );
});

test("sanitizeFtsQuery - preserves original tokens when the query is stopword-only", () => {
  assert.deepStrictEqual(sanitizeFtsQuery("what is the"), `"what" "is" "the"`);
});

test("sanitizeFtsQuery - keeps Unicode letters (Arabic) for the unicode61 tokenizer", () => {
  assert.deepStrictEqual(
    sanitizeFtsQuery("\u0645\u0631\u062d\u0628\u0627"),
    `"\u0645\u0631\u062d\u0628\u0627"`,
  );
});

test("sanitizeFtsQuery - returns empty for pure punctuation (no searchable tokens)", () => {
  assert.deepStrictEqual(sanitizeFtsQuery("*** ??? !!!"), "");
});

const builder = new LibsqlSearchQueryBuilder(2);
const include = { include: { subjects: ["urn:s"] } };
// The filter's bind values, in the form the installed worlds-sqlite renders.
const { filterArgs } = buildIncludeExcludeFilterClauses(include, {
  subjects: "s",
  predicates: "p",
  graphs: "g",
});

test("LibsqlSearchQueryBuilder - hybrid plan fuses both filtered branches", () => {
  const { sql, args } = builder.buildSearchQuery(
    { query: "bagels", ...include },
    { vectorJson: "[0,1]", limit: 5 },
  );
  assert.equal(sql.includes("FULL OUTER JOIN vec_matches"), true);
  assert.equal(sql.includes("vector_distance_cos"), true);
  // Vector branch, keyword branch, then the final limit.
  assert.deepStrictEqual(args, [
    "[0,1]",
    ...filterArgs,
    5,
    '"bagels"',
    ...filterArgs,
    5,
    5,
  ]);
});

test("LibsqlSearchQueryBuilder - vector-only plan without keyword tokens", () => {
  const { sql, args } = builder.buildSearchQuery(
    { query: "!!!" },
    { vectorJson: "[0,1]", limit: 5 },
  );
  assert.equal(sql.includes("WITH vec_matches AS ("), true);
  assert.equal(sql.includes("vector_top_k"), true);
  assert.equal(sql.includes("chunks_fts"), false);
  assert.deepStrictEqual(args, ["[0,1]", 5, 5]);
});

test("LibsqlSearchQueryBuilder - keyword-only plan without a vector", () => {
  const { sql, args } = builder.buildSearchQuery(
    { query: "bagels", ...include },
    { limit: 5 },
  );
  assert.equal(sql.includes("vec_matches"), false);
  assert.deepStrictEqual(args, ['"bagels"', ...filterArgs, 5, 5]);
});

test("LibsqlSearchQueryBuilder - empty plan without tokens or a vector", () => {
  for (const query of ["", "   ", "!!!"]) {
    const { sql, args } = builder.buildSearchQuery({ query }, { limit: 5 });
    assert.equal(sql.includes("WHERE 0 = 1"), true);
    assert.deepStrictEqual(args, []);
  }
});
