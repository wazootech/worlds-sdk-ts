import { expect, test } from "bun:test";
import { cosineSimilarity } from "./cosine-similarity.ts";

test("cosineSimilarity is 1 for the same direction and 0 for orthogonal vectors", () => {
  expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  expect(cosineSimilarity([1, 0], [-1, 0])).toBe(-1);
});

test("cosineSimilarity is 0 when either vector has no length", () => {
  expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
  expect(cosineSimilarity([], [])).toBe(0);
});

test("cosineSimilarity throws on vectors of different lengths", () => {
  expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow(
    "cannot compare vectors of 2 and 3 dimensions",
  );
});
