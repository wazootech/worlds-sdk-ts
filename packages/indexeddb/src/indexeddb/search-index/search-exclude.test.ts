import { test } from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { createIdbSubject } from "./idb-test-support.ts";

const { defaultGraph, literal, namedNode, quad } = DataFactory;

const fact = (subject: string, predicate: string, graph?: string) =>
  quad(
    namedNode(subject),
    namedNode(predicate),
    literal(`${subject} bagels`),
    graph ? namedNode(graph) : defaultGraph(),
  );

const facts = [
  fact("urn:a", "urn:p", "urn:g1"),
  fact("urn:b", "urn:p"),
  fact("urn:c", "urn:q", "urn:g1"),
  fact("urn:d", "urn:p", "urn:g1"),
];

/** Every text gets the same vector, so a vector search alone returns every fact. */
const embeddingService = {
  embed: (texts: string[]) =>
    Promise.resolve(texts.map(() => [1, ...Array<number>(31).fill(0)])),
};

/** subjectsFound runs a search over the facts and returns the subjects it found. */
async function subjectsFound(request: SearchRequest): Promise<string[]> {
  const subject = await createIdbSubject({ embeddingService });
  await subject.commit({ insertions: facts, deletions: [] });
  const { results } = await subject.index.search(request);
  return (results ?? []).map((result) => result.subject).sort();
}

const exclusions: Array<[string, SearchRequest["exclude"], string[]]> = [
  ["a subject", { subjects: ["urn:a"] }, ["urn:b", "urn:c", "urn:d"]],
  ["a predicate", { predicates: ["urn:q"] }, ["urn:a", "urn:b", "urn:d"]],
  ["the default graph", { graphs: [""] }, ["urn:a", "urn:c", "urn:d"]],
  [
    "any criterion",
    { subjects: ["urn:a"], predicates: ["urn:q"], graphs: [""] },
    ["urn:d"],
  ],
  ["nothing", {}, ["urn:a", "urn:b", "urn:c", "urn:d"]],
];
for (const [name, exclude, expected] of exclusions) {
  // "bagels" matches by keyword and vector, "nothing" by vector only.
  for (const query of ["bagels", "nothing"]) {
    test(`search for "${query}" excludes ${name}`, async () => {
      assert.deepStrictEqual(await subjectsFound({ query, exclude }), expected);
    });
  }
}

test("search applies include and exclude together", async () => {
  const request: SearchRequest = {
    query: "bagels",
    include: { graphs: ["urn:g1"] },
    exclude: { subjects: ["urn:a"] },
  };
  assert.deepStrictEqual(await subjectsFound(request), ["urn:c", "urn:d"]);
});
