import { expect, test } from "bun:test";
import { fuseRanks } from "./fuse-ranks.ts";
import { normalizeRrfScore } from "./rrf-score.ts";

test("fuseRanks - a hit at rank 0 in every list scores 1", () => {
  expect(fuseRanks([["a"], ["a"], ["a"]]).get("a")).toBeCloseTo(1, 12);
});

test("fuseRanks - matches the two-list hybrid score", () => {
  const scores = fuseRanks([
    ["a", "b"],
    ["b", "c"],
  ]);
  expect(scores.get("a")).toBeCloseTo(normalizeRrfScore(0) / 2, 12);
  expect(scores.get("b")).toBeCloseTo(
    (normalizeRrfScore(1) + normalizeRrfScore(0)) / 2,
    12,
  );
  expect(scores.get("c")).toBeCloseTo(normalizeRrfScore(1) / 2, 12);
});

test("fuseRanks - a hit in one of n lists scores at most 1/n", () => {
  const scores = fuseRanks([["a"], [], [], []]);
  expect(scores.get("a")).toBeCloseTo(0.25, 12);
});

test("fuseRanks - a repeated id counts once per list, at its best rank", () => {
  const scores = fuseRanks([["a", "a", "a"]]);
  expect(scores.get("a")).toBeCloseTo(1, 12);
});

test("fuseRanks - no lists gives no scores", () => {
  expect(fuseRanks([]).size).toBe(0);
});
