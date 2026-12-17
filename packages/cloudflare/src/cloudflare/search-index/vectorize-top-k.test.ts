import assert from "node:assert/strict";
import test from "node:test";
import { createExactFilterWorld, fact } from "./exact-filter-test-helpers.ts";
import { LimitedVectorize } from "./limited-vectorize.ts";

const facts = Array.from({ length: 60 }, (_, index) =>
  fact(index / 10, `urn:s${index}`),
);

// Vectorize returns at most 50 results with metadata (#124).
test("search keeps vector results when it asks for more than 50 candidates", async () => {
  for (const candidateCount of [50, 51, 100]) {
    const vectorize = new LimitedVectorize();
    const world = await createExactFilterWorld(
      facts,
      vectorize,
      candidateCount,
    );
    try {
      const { mode, results } = await world.sdk.search({ query: "breakfast" });
      assert.equal(mode, "semantic", `candidateCount ${candidateCount}`);
      assert.equal(results?.length, 50, `candidateCount ${candidateCount}`);
      assert.equal(results?.[0]?.subject, "urn:s0");
    } finally {
      await world.d1.dispose();
    }
  }
});
