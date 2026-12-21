import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { SqliteSearchQueryBuilder } from "./sqlite-search-query-builder.ts";

const builder = new SqliteSearchQueryBuilder(32, { vectorSupported: true });

test("SqliteSearchQueryBuilder - validates vector dimensions", () => {
  assertEquals(new SqliteSearchQueryBuilder(32).vectorDimensions, 32);
  try {
    new SqliteSearchQueryBuilder(0);
    throw new Error("expected rejection");
  } catch (error) {
    assertEquals((error as Error).message.includes("vectorDimensions"), true);
  }
});

test("SqliteSearchQueryBuilder - keyword plan with filters and limits", () => {
  const plan = builder.buildSearchQuery(
    { query: "needle", include: { graphs: ["urn:g"] }, topK: 5 },
    { limit: 5 },
  );
  assertEquals(plan.mode, "keyword");
  if (plan.mode === "keyword") {
    assertEquals(plan.keyword!.sql.includes("chunks_fts MATCH ?"), true);
    assertEquals(
      plan.keyword!.sql.includes(
        "chunks.graph IN (SELECT value FROM json_each(?))",
      ),
      true,
    );
    // The filter binds come before the candidate limit: it applies first.
    assertEquals(plan.keyword!.args, ['"needle"', '["urn:g"]', 5, 5]);
  }
});

test("SqliteSearchQueryBuilder - vector-only plan when no keyword tokens", () => {
  const plan = builder.buildSearchQuery(
    { query: "!!!" },
    { vectorJson: "[0,0]", limit: 10 },
  );
  assertEquals(plan.mode, "vector");
  if (plan.mode === "vector") {
    assertEquals(
      plan.vectors[0]!.statement.sql.includes("embedding MATCH ? AND k = ?"),
      true,
    );
    // Without a filter, the KNN query has no rowid constraint.
    assertEquals(plan.vectors[0]!.statement.sql.includes("rowid IN"), false);
    assertEquals(plan.vectors[0]!.statement.args, ["[0,0]", 10, 10]);
  }
});

test("SqliteSearchQueryBuilder - filtered vector plan filters inside the KNN query", () => {
  const plan = builder.buildSearchQuery(
    { query: "!!!", exclude: { subjects: ["urn:s"] } },
    { vectorJson: "[0,0]", limit: 10 },
  );
  assertEquals(plan.mode, "vector");
  if (plan.mode === "vector") {
    const [knn] = plan.vectors[0]!.statement.sql.split("final AS");
    assertEquals(
      knn.includes(
        "k = ? AND rowid IN (SELECT chunks.id FROM chunks WHERE chunks.subject NOT IN",
      ),
      true,
    );
    assertEquals(plan.vectors[0]!.statement.args, [
      "[0,0]",
      10,
      '["urn:s"]',
      10,
    ]);
  }
});

test("SqliteSearchQueryBuilder - hybrid plan emits both branches", () => {
  const plan = builder.buildSearchQuery(
    { query: "needle" },
    { vectorJson: "[0,0]", limit: 10 },
  );
  assertEquals(plan.mode, "hybrid");
  if (plan.mode === "hybrid") {
    assertEquals(plan.keyword!.sql.includes("chunks_fts MATCH ?"), true);
    assertEquals(
      plan.vectors[0]!.statement.sql.includes("embedding MATCH ? AND k = ?"),
      true,
    );
    assertEquals(plan.limit, 10);
  }
});

test("SqliteSearchQueryBuilder - none plan for empty query without vector", () => {
  const plan = builder.buildSearchQuery({ query: "" }, { limit: 10 });
  assertEquals(plan.mode, "none");
  const punct = builder.buildSearchQuery({ query: "???" }, { limit: 10 });
  assertEquals(punct.mode, "none");
});

test("SqliteSearchQueryBuilder - keyword-only builder never emits vec0 SQL", () => {
  const keywordOnly = new SqliteSearchQueryBuilder(32, {
    vectorSupported: false,
  });
  const plan = keywordOnly.buildSearchQuery(
    { query: "needle" },
    { vectorJson: "[0,0]", limit: 10 },
  );
  // Vector JSON is ignored when the vec0 table does not exist.
  assertEquals(plan.mode, "keyword");
  if (plan.mode === "keyword") {
    assertEquals(plan.keyword!.sql.includes("chunks_vec"), false);
  }
  const deletions = keywordOnly.buildDeleteByQuadIds(["q1"]);
  for (const statement of deletions) {
    assertEquals(statement.sql.includes("chunks_vec"), false);
  }
  const vecEnabled = new SqliteSearchQueryBuilder(32, {
    vectorSupported: true,
  });
  const vecDeletions = vecEnabled.buildDeleteByQuadIds(["q1"]);
  assertEquals(vecDeletions.length, 2);
  assertEquals(vecDeletions[0].sql.startsWith("DELETE FROM chunks_vec"), true);
});

test("SqliteSearchQueryBuilder - vec insert pairs with the last inserted chunk row", () => {
  const insert = builder.buildInsertChunk({
    quad_id: "q1",
    subject: "s",
    predicate: "p",
    graph: "",
    value: "v",
    fts_value: "v",
  });
  assertEquals(insert.args?.length, 6);

  const vec = builder.buildInsertVecForLastChunk("[0,0]");
  assertEquals(vec.sql.includes("last_insert_rowid()"), true);
  assertEquals(vec.args, ["[0,0]"]);
});
