import assert from "node:assert/strict";
import { test } from "node:test";
import type { SearchResultRow } from "./js-search-engine.ts";
import { fuseWithRrf, RRF_K } from "./rrf-fusion.ts";

/** row builds a search row for chunk `id`, ranked in one branch. */
function row(id: number, ranks: Partial<SearchResultRow>): SearchResultRow {
  return {
    chunkId: id,
    subject: `urn:s${id}`,
    predicate: "urn:p",
    graph: "urn:g",
    value: `text${id}`,
    ...ranks,
  };
}

const keyword = [row(1, { keywordRank: 1 }), row(2, { keywordRank: 2 })];
const vector = [row(2, { vectorRank: 1 }), row(3, { vectorRank: 2 })];
const rrf = (rank: number) => 1 / (RRF_K + rank);

test("fuseWithRrf - RRF_K constant is 60", () => {
  assert.deepStrictEqual(RRF_K, 60);
});

test("fuseWithRrf puts the sum in fusedScore and ranks by it", () => {
  const fused = fuseWithRrf(keyword, vector, 10);
  assert.deepStrictEqual(
    fused.map((r) => [r.chunkId, r.fusedScore]),
    [
      [2, rrf(2) + rrf(1)],
      [1, rrf(1)],
      [3, rrf(2)],
    ],
  );
});

test("fuseWithRrf keeps each branch's own contribution", () => {
  const fused = fuseWithRrf(keyword, vector, 10);
  const scores = (id: number) => {
    const found = fused.find((r) => r.chunkId === id)!;
    return [found.keywordScore, found.vectorScore];
  };
  assert.deepStrictEqual(scores(1), [rrf(1), 0]);
  assert.deepStrictEqual(scores(2), [rrf(2), rrf(1)]);
  assert.deepStrictEqual(scores(3), [0, rrf(2)]);
});

test("fuseWithRrf keeps only the top `limit` rows", () => {
  const fused = fuseWithRrf(keyword, vector, 1);
  assert.deepStrictEqual(
    fused.map((r) => r.chunkId),
    [2],
  );
});
