import assert from "node:assert/strict";
import test from "node:test";
import { normalizeRrfScore } from "@wazootech/worlds-sdk/search-index";
import { fuseRankedLists } from "./cloudflare-search-index-fusion.ts";

/** keywordList ranks the ids as the keyword query returns them, best first. */
const keywordList = (ids: string[]) =>
  ids.map((id, rankIndex) => ({
    id,
    subject: `urn:${id}`,
    predicate: "urn:p",
    graph: "",
    text: `text of ${id}`,
    score: normalizeRrfScore(rankIndex),
    scoreType: "rrf" as const,
    rankIndex,
  }));

/** vectorList gives every id a cosine that is normal for a good match. */
const vectorList = (ids: string[]) =>
  ids.map((id, rank) => ({ id, score: 0.5 - rank / 100 }));

const order = (keyword: string[], vector: string[]) =>
  fuseRankedLists(keywordList(keyword), vectorList(vector)).results.map(
    ({ result }) => result.id,
  );

test("the best vector-only hit outranks weaker keyword-only hits", () => {
  const keyword = Array.from({ length: 11 }, (_, rank) => `k${rank}`);
  const ids = order(keyword, ["v0", "v1"]);
  assert.ok(ids.indexOf("v0") < ids.indexOf("k1"));
  assert.ok(ids.indexOf("v1") < ids.indexOf("k10"));
});

test("a hit in both lists outranks the best hit of one list", () => {
  assert.deepStrictEqual(order(["k", "both"], ["v", "both"])[0], "both");
});

test("neither list is favored: the same ranks give the same scores", () => {
  const { mode, results } = fuseRankedLists(
    keywordList(["k0", "k1"]),
    vectorList(["v0", "v1"]),
  );
  assert.strictEqual(mode, "hybrid");
  const score = Object.fromEntries(
    results.map(({ score, result }) => [result.id, score]),
  );
  assert.deepStrictEqual([score.k0, score.k1], [score.v0, score.v1]);
  for (const { score, result } of results) {
    assert.strictEqual(result.score, score);
    assert.strictEqual(result.scoreType, "rrf");
    assert.ok(!("rankIndex" in result));
  }
});

test("a hit in both lists keeps the text that the keyword query read", () => {
  const { results } = fuseRankedLists(keywordList(["a"]), vectorList(["a"]));
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0]!.score, 1);
  assert.strictEqual(results[0]!.result.text, "text of a");
});

test("a hit that a list repeats counts once, at its best rank", () => {
  const { results } = fuseRankedLists(
    keywordList(["a", "a", "b"]),
    vectorList(["a", "a"]),
  );
  assert.deepStrictEqual(
    results.map(({ score, result }) => [result.id, score]),
    [
      ["a", 1],
      ["b", normalizeRrfScore(2) / 2],
    ],
  );
});

test("vector hits alone keep their cosine", () => {
  const { mode, results } = fuseRankedLists([], vectorList(["v"]));
  assert.strictEqual(mode, "semantic");
  assert.strictEqual(results[0]!.result.scoreType, "cosine");
  assert.strictEqual(results[0]!.score, 0.5);
});
