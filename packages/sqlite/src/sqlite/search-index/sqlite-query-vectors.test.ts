import { test } from "node:test";
import { assertEquals, assertThrows } from "@std/assert";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import {
  embedQueryVectors,
  selectVectorSpaces,
} from "./sqlite-query-vectors.ts";
import type { SqliteVectorSpace } from "./sqlite-vector-tables.ts";

const space = (modelId: string, service: EmbeddingService, dimensions = 2) =>
  ({
    modelId,
    service,
    table: `chunks_vec_${modelId}`,
    dimensions,
    cosine: true,
  }) satisfies SqliteVectorSpace;

const failing: EmbeddingService = {
  embed: () => Promise.reject(new Error("offline")),
};

const spaces = [
  space("a", new FakeEmbeddingService(2)),
  space("b", new FakeEmbeddingService(2)),
];

test("selectVectorSpaces - defaults to the first model only", () => {
  assertEquals(selectVectorSpaces(spaces, { query: "q" }), [spaces[0]]);
  assertEquals(selectVectorSpaces([], { query: "q" }), []);
});

test("selectVectorSpaces - model and models pick spaces in request order", () => {
  assertEquals(selectVectorSpaces(spaces, { query: "q", model: "b" }), [
    spaces[1],
  ]);
  assertEquals(
    selectVectorSpaces(spaces, { query: "q", models: ["b", "a"], model: "a" }),
    [spaces[1], spaces[0]],
  );
});

test("selectVectorSpaces - an unknown model names the known ones", () => {
  assertThrows(
    () => selectVectorSpaces(spaces, { query: "q", model: "c" }),
    RangeError,
    "unknown embedding model c; this store has: a, b",
  );
  assertThrows(
    () => selectVectorSpaces([], { query: "q", models: ["c"] }),
    RangeError,
    "unknown embedding model c; this store has: none",
  );
});

test("embedQueryVectors - embeds once per space", async () => {
  assertEquals(await embedQueryVectors(spaces, "q"), [
    { modelId: "a", table: "chunks_vec_a", vectorJson: "[1,0]" },
    { modelId: "b", table: "chunks_vec_b", vectorJson: "[1,0]" },
  ]);
});

test("embedQueryVectors - leaves out failing and wrong-width models", async () => {
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (message: string) => warnings.push(message);
  try {
    const vectors = await embedQueryVectors(
      [
        space("bad", failing),
        space("wide", new FakeEmbeddingService(3)),
        spaces[1]!,
      ],
      "q",
    );
    assertEquals(
      vectors.map((vector) => vector.modelId),
      ["b"],
    );
  } finally {
    console.warn = warn;
  }
  assertEquals(warnings, [
    "[Search Warning] Embedding model bad failed; searching without it. Reason: offline",
    "[Search Warning] Embedding model wide failed; searching without it. Reason: query embedding length 3 does not match vectorDimensions 2",
  ]);
});

test("selectVectorSpaces - a repeated model is searched once", () => {
  assertEquals(
    selectVectorSpaces(spaces, { query: "q", models: ["b", "a", "b"] }),
    [spaces[1], spaces[0]],
  );
});
