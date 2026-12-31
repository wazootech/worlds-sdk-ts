import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { assertEquals } from "@std/assert";
import { SqliteSearchIndex } from "./sqlite-search-index.ts";
import { insertChunkRowForTest } from "./search-index-test-helpers.ts";
import {
  createTestSqliteConnectionDriver,
  setupSqliteSchemaForTest,
  testSearchQueryBuilderFor,
} from "../sqlite-test-fixtures.ts";

const VACCINE = "the covid-19 vaccine";
const DOG = "Ethan's dog is called Rex";
const RUNTIME = "The server runs on node.js 24.11";
const PERSIAN = "می‌خواهم";

/** createSearch stores the texts and returns a search over them, sorted by text. */
async function createSearch(texts: string[]) {
  const connection = createTestSqliteConnectionDriver(
    new DatabaseSync(":memory:", { allowExtension: true }),
    { vectorSupported: false },
  );
  await setupSqliteSchemaForTest(connection);
  const searchQueryBuilder = testSearchQueryBuilderFor(connection);
  for (const [index, value] of texts.entries()) {
    await insertChunkRowForTest(connection, searchQueryBuilder, {
      quad_id: `q${index}`,
      subject: `urn:s${index}`,
      predicate: "urn:p",
      graph: "",
      value,
    });
  }
  const searchIndex = new SqliteSearchIndex({ connection, searchQueryBuilder });
  return async (query: string) => {
    const { results } = await searchIndex.search({ query });
    return (results ?? []).map((result) => result.text).sort();
  };
}

test("SqliteSearchIndex - finds words with punctuation inside", async () => {
  const search = await createSearch([VACCINE, DOG, RUNTIME, PERSIAN]);
  const cases: Array<[string, string | undefined]> = [
    ["covid-19", VACCINE],
    ["covid 19", VACCINE],
    ["COVID-19!", VACCINE],
    ["covid", VACCINE],
    ["Ethan's dog", DOG],
    ["Ethan’s dog", DOG],
    ["ethan", DOG],
    ["node.js", RUNTIME],
    ["node.js version", RUNTIME],
    ["version", undefined],
    ["is it node.js", RUNTIME],
    ["24.11", RUNTIME],
    [PERSIAN, PERSIAN],
  ];
  for (const [query, text] of cases) {
    assertEquals(await search(query), text ? [text] : [], query);
  }
});

test("SqliteSearchIndex - the parts of one word must be next to each other", async () => {
  const search = await createSearch(["19 new covid cases", VACCINE]);
  assertEquals(await search("covid-19"), [VACCINE]);
  assertEquals(await search("covid 19"), ["19 new covid cases", VACCINE]);
});

test("SqliteSearchIndex - FTS5 syntax in a query is plain text", async () => {
  const search = await createSearch([VACCINE, DOG]);
  const cases: Array<[string, string[]]> = [
    ['"covid', [VACCINE]],
    ['covid" AND "dog', [DOG, VACCINE]],
    ["vaccine AND dog", [DOG, VACCINE]],
    ["vaccine NOT covid", [VACCINE]],
    ["cov*", []],
    ["covid*", [VACCINE]],
    ["^covid", [VACCINE]],
    ["-covid", [VACCINE]],
    ["+covid", [VACCINE]],
    ["(covid", [VACCINE]],
    ["(covid) AND (vaccine)", [VACCINE]],
    ["NEAR(covid dog, 5)", [DOG]],
    ["fts_value:covid", []],
    ["{no_column} : covid", [VACCINE]],
    ["covid\u0000vaccine", []],
    ["\\", []],
    ['"', []],
    ['""', []],
    ["*", []],
    ["( ) : ^ - + { } , .", []],
    ["", []],
    ["   ", []],
    ["́", []],
    ["\u{1F680}", []],
  ];
  for (const [query, texts] of cases) {
    assertEquals(await search(query), texts, JSON.stringify(query));
  }
});
