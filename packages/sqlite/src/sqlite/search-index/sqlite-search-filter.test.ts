import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { assertEquals } from "@std/assert";
import type { QuadFilter } from "@wazootech/worlds-sdk";
import { SqliteSearchIndex } from "./sqlite-search-index.ts";
import { insertChunkRowForTest } from "./search-index-test-helpers.ts";
import {
  createTestSqliteConnectionDriver,
  setupSqliteSchemaForTest,
  testSearchQueryBuilderFor,
} from "../sqlite-test-fixtures.ts";

// D1 allows 100 bound parameters in a query, and SQLite allows 32,766.
const D1_MAX_PARAMETERS = 100;

const names = (prefix: string, count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => `urn:${prefix}${from + index}`);

/** createFilteredSearch stores 300 matching facts and returns the subjects a filter finds. */
async function createFilteredSearch() {
  const connection = createTestSqliteConnectionDriver(
    new DatabaseSync(":memory:", { allowExtension: true }),
    { vectorSupported: false },
  );
  await setupSqliteSchemaForTest(connection);
  const searchQueryBuilder = testSearchQueryBuilderFor(connection);
  for (let index = 0; index < 300; index++) {
    await insertChunkRowForTest(connection, searchQueryBuilder, {
      quad_id: `q${index}`,
      subject: `urn:s${index}`,
      predicate: `urn:p${index}`,
      graph: index === 0 ? "" : `urn:g${index}`,
      value: "bagels",
    });
  }
  const searchIndex = new SqliteSearchIndex({
    connection,
    searchQueryBuilder,
    limit: 300,
  });
  return async (filter: QuadFilter) => {
    const plan = searchQueryBuilder.buildSearchQuery(
      { query: "bagels", ...filter },
      { limit: 300 },
    );
    if (plan.mode !== "keyword") throw new Error(`unexpected ${plan.mode}`);
    const parameters = plan.statement.args?.length ?? 0;
    assertEquals(parameters <= D1_MAX_PARAMETERS, true, `${parameters} bound`);
    const { results } = await searchIndex.search({
      query: "bagels",
      ...filter,
    });
    return (results ?? []).map((result) => result.subject).sort();
  };
}

test("SqliteSearchIndex - filter lists longer than D1's parameter limit", async () => {
  const search = await createFilteredSearch();
  const first = names("s", 150).sort();
  const last = names("s", 150, 150).sort();
  for (const [field, prefix] of [
    ["subjects", "s"],
    ["predicates", "p"],
    ["graphs", "g"],
  ] as const) {
    const values = names(prefix, 150, 150);
    assertEquals(await search({ include: { [field]: values } }), last, field);
    assertEquals(await search({ exclude: { [field]: values } }), first, field);
  }
});

test("SqliteSearchIndex - include and exclude lists apply together", async () => {
  const search = await createFilteredSearch();
  assertEquals(
    await search({
      include: { subjects: names("s", 200), graphs: names("g", 200) },
      exclude: { predicates: names("p", 199) },
    }),
    ["urn:s199"],
  );
});

test("SqliteSearchIndex - filter values are exact text", async () => {
  const search = await createFilteredSearch();
  // The default graph is the empty string.
  assertEquals(await search({ include: { graphs: [""] } }), ["urn:s0"]);
  assertEquals(
    await search({ include: { subjects: ['urn:"s1', "urn:s1\\", "urn:s2"] } }),
    ["urn:s2"],
  );
  assertEquals((await search({ include: { subjects: [] } })).length, 300);
});
