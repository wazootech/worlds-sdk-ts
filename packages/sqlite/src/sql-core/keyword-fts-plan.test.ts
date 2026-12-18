import { test } from "node:test";
import { assertEquals } from "@std/assert";
import {
  buildIncludeExcludeFilterClauses,
  buildKeywordFtsStatement,
  generatePlaceholders,
  RRF_FUSION_K,
} from "./keyword-fts-plan.ts";

test("generatePlaceholders - comma-delimited bound variables", () => {
  assertEquals(generatePlaceholders(1), "?");
  assertEquals(generatePlaceholders(3), "?, ?, ?");
});

test("buildIncludeExcludeFilterClauses - binds each list as one JSON parameter", () => {
  const { whereClauses, filterArgs } = buildIncludeExcludeFilterClauses(
    {
      include: { graphs: ["urn:g1", "urn:g2"] },
      exclude: { subjects: ["urn:secret"] },
    },
    {
      subjects: "chunks.subject",
      predicates: "chunks.predicate",
      graphs: "chunks.graph",
    },
  );
  assertEquals(whereClauses, [
    "chunks.subject NOT IN (SELECT value FROM json_each(?))",
    "chunks.graph IN (SELECT value FROM json_each(?))",
  ]);
  assertEquals(filterArgs, ['["urn:secret"]', '["urn:g1","urn:g2"]']);
});

test("buildKeywordFtsStatement - FTS5 plan with RRF scoring and stable arg order", () => {
  const statement = buildKeywordFtsStatement({
    sanitizedQuery: '"needle"',
    limit: 5,
    whereFilter: "WHERE chunks.graph IN (?)",
    filterArgs: ["urn:g"],
  });
  assertEquals(statement.sql.includes("chunks_fts MATCH ?"), true);
  assertEquals(
    statement.sql.includes(`1.0 / (${RRF_FUSION_K} + fts_matches.rank_number)`),
    true,
  );
  // Match expression, filter binds, candidate limit, then the final limit:
  // the filter applies before the candidate limit.
  assertEquals(statement.args, ['"needle"', "urn:g", 5, 5]);
  const [matches] = statement.sql.split("final AS");
  assertEquals(matches.includes("chunks.graph IN (?)"), true);
});

test("buildKeywordFtsStatement - no join before the limit without a filter", () => {
  const statement = buildKeywordFtsStatement({
    sanitizedQuery: '"needle"',
    limit: 5,
    whereFilter: "",
    filterArgs: [],
  });
  const [matches] = statement.sql.split("final AS");
  assertEquals(matches.includes("JOIN chunks"), false);
  assertEquals(statement.args, ['"needle"', 5, 5]);
});
