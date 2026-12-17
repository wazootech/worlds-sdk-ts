import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHybridQuery } from "./hybrid-query-sql.ts";

const options = { chunksTableName: "chunks", ftsLanguage: "english" };
const vectorJson = "[0,1]";

/** branch returns the SQL of one CTE, up to the next one. */
const branch = (sql: string, name: string): string =>
  sql.slice(sql.indexOf(`${name} AS (`)).split(/\), \w+ AS \(/)[0];

test("buildHybridQuery - filters inside both branches, before each LIMIT", () => {
  const { sql, params } = buildHybridQuery(
    {
      query: "bagels",
      include: { subjects: ["urn:s"] },
      exclude: { graphs: ["urn:g1", "urn:g2"] },
      topK: 5,
    },
    { ...options, vectorJson },
  );
  // The filter binds first; both branches reuse its parameters.
  const filter = "AND (subject IN ($1)) AND (graph NOT IN ($2, $3))";
  const fts = branch(sql, "fts_matches");
  assert.equal(
    fts.includes(`WHERE tsv @@ plainto_tsquery($4::regconfig, $5) ${filter}`),
    true,
  );
  assert.equal(fts.trimEnd().endsWith("LIMIT $6"), true);
  const vec = branch(sql, "vec_matches");
  assert.equal(
    vec.includes(
      `FROM (SELECT id, embedding FROM chunks WHERE embedding IS NOT NULL ${filter} OFFSET 0) AS filtered`,
    ),
    true,
  );
  assert.equal(vec.includes("ORDER BY embedding <=> $7::vector"), true);
  assert.equal(sql.includes("FULL OUTER JOIN vec_matches"), true);
  assert.deepStrictEqual(params, [
    "urn:s",
    "urn:g1",
    "urn:g2",
    "english",
    "bagels",
    5,
    vectorJson,
    5,
    5,
  ]);
});

test("buildHybridQuery - reads the vector index without a filter", () => {
  const { sql, params } = buildHybridQuery(
    { query: " " },
    { ...options, vectorJson },
  );
  assert.equal(sql.includes("fts_matches"), false);
  assert.equal(sql.includes("OFFSET 0"), false);
  assert.equal(branch(sql, "vec_matches").includes("FROM chunks\n"), true);
  assert.equal(
    sql.includes("vec_matches JOIN chunks c ON c.id = vec_matches.id"),
    true,
  );
  assert.deepStrictEqual(params, [vectorJson, 100, 100]);
});

test("buildHybridQuery - keyword branch alone without a vector", () => {
  const { sql, params } = buildHybridQuery(
    { query: "bagels", exclude: { predicates: ["urn:p"] }, topK: 2.7 },
    options,
  );
  assert.equal(sql.includes("vec_matches"), false);
  assert.equal(sql.includes("AND (predicate NOT IN ($1))"), true);
  assert.deepStrictEqual(params, ["urn:p", "english", "bagels", 2, 2]);
});

test("buildHybridQuery - no branch, no rows", () => {
  const { sql, params } = buildHybridQuery({ query: "", topK: 0 }, options);
  assert.equal(
    sql,
    "SELECT NULL::text AS subject, NULL::text AS predicate, " +
      "NULL::text AS graph, NULL::text AS text, 0::numeric AS combined_rank " +
      "WHERE 1 = 0",
  );
  assert.deepStrictEqual(params, []);
});
