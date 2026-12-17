import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFtsMatchesSql,
  buildVecMatchesSql,
} from "./libsql-search-matches-sql.ts";

const noFilter = { whereClauses: [], filterArgs: [] };
const filter = {
  whereClauses: ["chunks.subject IN (SELECT value FROM json_each(?))"],
  filterArgs: ['["urn:s"]'],
};

test("buildFtsMatchesSql - ranks FTS rows alone without a filter", () => {
  const { sql, args } = buildFtsMatchesSql('"bagels"', 5, noFilter);
  assert.equal(sql.includes("JOIN chunks"), false);
  assert.equal(sql.includes("ORDER BY rank"), true);
  assert.deepStrictEqual(args, ['"bagels"', 5]);
});

test("buildFtsMatchesSql - applies the filter before the LIMIT", () => {
  const { sql, args } = buildFtsMatchesSql('"bagels"', 5, filter);
  assert.equal(
    sql.includes(
      "WHERE chunks_fts MATCH ? AND chunks.subject IN (SELECT value FROM json_each(?))",
    ),
    true,
  );
  assert.equal(sql.trimEnd().endsWith("LIMIT ?"), true);
  assert.deepStrictEqual(args, ['"bagels"', '["urn:s"]', 5]);
});

test("buildVecMatchesSql - reads the vector index without a filter", () => {
  const { sql, args } = buildVecMatchesSql("[0,1]", 5, noFilter);
  assert.equal(sql.includes("vector_top_k('idx_chunks_vector'"), true);
  assert.deepStrictEqual(args, ["[0,1]", 5]);
});

test("buildVecMatchesSql - ranks the filter's chunks by exact distance", () => {
  const { sql, args } = buildVecMatchesSql("[0,1]", 5, filter);
  assert.equal(sql.includes("vector_top_k"), false);
  assert.equal(
    sql.includes("ORDER BY vector_distance_cos(chunks.vector, vector32(?))"),
    true,
  );
  assert.equal(
    sql.includes(
      "WHERE chunks.vector IS NOT NULL AND chunks.subject IN (SELECT value FROM json_each(?))",
    ),
    true,
  );
  assert.equal(sql.trimEnd().endsWith("LIMIT ?"), true);
  assert.deepStrictEqual(args, ["[0,1]", '["urn:s"]', 5]);
});
