import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { createHybridContext } from "./cloudflare-search-index-hybrid-test-helpers.ts";

const { defaultGraph, literal, namedNode, quad } = DataFactory;

const fact = (subject: string, predicate: string, graph?: string) =>
  quad(
    namedNode(subject),
    namedNode(predicate),
    literal(`${subject} likes bagels`),
    graph ? namedNode(graph) : defaultGraph(),
  );

const facts = [
  fact("urn:a", "urn:p", "urn:g1"),
  fact("urn:b", "urn:p"),
  fact("urn:c", "urn:q", "urn:g1"),
  fact("urn:d", "urn:p", "urn:g1"),
];

const scopes: Array<[string, Partial<SearchRequest>, string[]]> = [
  ["nothing", {}, ["urn:a", "urn:b", "urn:c", "urn:d"]],
  [
    "included subjects",
    { include: { subjects: ["urn:a", "urn:b"] } },
    ["urn:a", "urn:b"],
  ],
  ["an included predicate", { include: { predicates: ["urn:q"] } }, ["urn:c"]],
  ["the included default graph", { include: { graphs: [""] } }, ["urn:b"]],
  [
    "every included criterion",
    { include: { predicates: ["urn:p"], graphs: ["urn:g1"] } },
    ["urn:a", "urn:d"],
  ],
  [
    "any excluded criterion",
    {
      exclude: { subjects: ["urn:a"], predicates: ["urn:q"], graphs: [""] },
    },
    ["urn:d"],
  ],
  [
    "include and exclude",
    { include: { graphs: ["urn:g1"] }, exclude: { subjects: ["urn:a"] } },
    ["urn:c", "urn:d"],
  ],
  ["no match", { include: { subjects: ["urn:none"] } }, []],
];

test("search applies include and exclude to keyword and vector results", async () => {
  const context = await createHybridContext();
  try {
    await context.quadStore.import({ source: { kind: "quads", quads: facts } });
    // "bagels" matches by keyword and vector, "breakfast" by vector only.
    for (const query of ["bagels", "breakfast"]) {
      for (const [name, scope, expected] of scopes) {
        const { results } = await context.searchIndex.search({
          query,
          ...scope,
        });
        assert.deepStrictEqual(
          (results ?? []).map((result) => result.subject).sort(),
          expected,
          `${query}, ${name}`,
        );
      }
    }
  } finally {
    await context.dispose();
  }
});

test("search ranks vector results without the ones it leaves out", async () => {
  const context = await createHybridContext();
  try {
    await context.quadStore.import({ source: { kind: "quads", quads: facts } });
    const { mode, results } = await context.searchIndex.search({
      query: "bagels",
      include: { subjects: ["urn:d"] },
    });
    // First in both lists scores 1, however many other facts are closer.
    assert.deepStrictEqual(mode, "hybrid");
    assert.deepStrictEqual(
      results?.map((result) => result.score),
      [1],
    );
  } finally {
    await context.dispose();
  }
});
