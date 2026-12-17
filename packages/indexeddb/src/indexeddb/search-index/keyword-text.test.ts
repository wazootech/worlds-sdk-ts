import { test } from "node:test";
import assert from "node:assert/strict";
import type { SearchChunkRecord } from "./idb-chunk-store.ts";
import { toChunkRecords } from "./idb-search-index-projector.ts";
import { searchKeyword, tokenize } from "./js-search-engine.ts";

const VACCINE = "The covid-19 vaccine, dose two.";
const DOG = "Ethan's dog is called Rex";
const RUNTIME = "The server runs on node.js 24.11";
const PERSIAN = "می‌خواهم";

/** chunksOf makes the records a commit stores for these texts. */
function chunksOf(texts: string[]): SearchChunkRecord[] {
  return toChunkRecords(
    texts.map((value, index) => ({
      chunk: {
        quad_id: `q${index}`,
        subject: `urn:s${index}`,
        predicate: "urn:p",
        graph: "",
        value,
      },
      ftsValue: value,
    })),
  ).map((record, index) => ({ ...record, id: index + 1 }));
}

function find(query: string, texts: string[]): string[] {
  return searchKeyword(query, chunksOf(texts), 10).map((row) => row.value);
}

const queries: Array<[string, string[]]> = [
  ["covid-19", [VACCINE]],
  ["covid 19", [VACCINE]],
  ["covid -- 19", [VACCINE]],
  ["covid--19", [VACCINE]],
  ["COVID-19!", [VACCINE]],
  ["vaccine", [VACCINE]],
  ["two", [VACCINE]],
  ["Ethan's dog", [DOG]],
  ["Ethan’s", [DOG]],
  ["ethan", [DOG]],
  ["node.js", [RUNTIME]],
  ["24.11", [RUNTIME]],
  [PERSIAN, [PERSIAN]],
  ["cov", []],
  ["19-covid", []],
  ["!!!", []],
  ["", []],
];
for (const [query, expected] of queries) {
  test(`searchKeyword finds ${JSON.stringify(query)}`, () => {
    assert.deepStrictEqual(
      find(query, [VACCINE, DOG, RUNTIME, PERSIAN]),
      expected,
    );
  });
}

test("searchKeyword needs the parts of one word next to each other", () => {
  assert.deepStrictEqual(find("covid-19", ["19 new covid cases"]), []);
});

test("searchKeyword counts a word as often as it is there", () => {
  const [first] = searchKeyword(
    "dog",
    chunksOf(["cat cat dog", "dog, dog; cat"]),
    10,
  );
  assert.deepStrictEqual(first!.value, "dog, dog; cat");
});

test("tokenize keeps the parts of a word together and drops filler words", () => {
  assert.deepStrictEqual(tokenize("Is it Ethan's covid-19 test? It's!"), [
    "ethan s",
    "covid 19",
    "test",
  ]);
});
