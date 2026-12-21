import assert from "node:assert/strict";
import test from "node:test";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { thrown } from "../../../../test/thrown.ts";
import { selectModels } from "../search-model-vectors.ts";
import type { CloudflareSearchIndexOptions } from "../cloudflare-search-index-options.ts";
import { FakeVectorSearchIndex } from "./fake-vector-search-index.ts";
import { MultiModelVectorSearchIndex } from "./multi-model-vector-search-index.ts";
import type { VectorSearchEntry } from "./vector-search-index.ts";

const service = new FakeEmbeddingService(2);

function setup() {
  const a = new FakeVectorSearchIndex();
  const b = new FakeVectorSearchIndex();
  const index = new MultiModelVectorSearchIndex([
    { modelId: "a", service, index: a },
    { modelId: "b", service, index: b },
  ]);
  return { a, b, index };
}

const entry = (
  id: string,
  vectors?: Record<string, number[]>,
): VectorSearchEntry => ({
  id,
  vector: new Float32Array([1, 0]),
  metadata: {},
  ...(vectors && {
    vectors: Object.fromEntries(
      Object.entries(vectors).map(([key, value]) => [
        key,
        new Float32Array(value),
      ]),
    ),
  }),
});

test("MultiModelVectorSearchIndex - routes each model's vector to its index", async () => {
  const { a, b, index } = setup();
  await index.upsert([
    entry("x", { a: [1, 0], b: [0, 1] }),
    entry("y", { a: [1, 1] }),
    entry("z"),
  ]);
  assert.deepStrictEqual(
    (await a.getByIds!(["x", "y", "z"])).map(({ id, vector }) => [
      id,
      [...vector],
    ]),
    [
      ["x", [1, 0]],
      ["y", [1, 1]],
    ],
  );
  assert.deepStrictEqual(
    (await b.getByIds!(["x", "y"])).map(({ id, vector }) => [id, [...vector]]),
    [["x", [0, 1]]],
  );
  assert.deepStrictEqual(
    await index.getByIds!(["y"]),
    await a.getByIds!(["y"]),
  );
  assert.deepStrictEqual(
    (await index.query([1, 1], { topK: 5 })).map((hit) => hit.id).sort(),
    ["x", "y"],
  );
});

test("MultiModelVectorSearchIndex - deletes reach every model", async () => {
  const { a, b, index } = setup();
  await index.upsert([
    entry("x", { a: [1, 0], b: [0, 1] }),
    entry("y", { a: [1, 0], b: [0, 1] }),
  ]);
  await index.deleteByIds(["x"]);
  assert.deepStrictEqual([a.size, b.size], [1, 1]);
  await index.deleteAll();
  assert.deepStrictEqual([a.size, b.size], [0, 0]);
});

test("MultiModelVectorSearchIndex - select picks models in request order", () => {
  const { index } = setup();
  const ids = (request: Parameters<typeof index.select>[0]) =>
    index.select(request).map((space) => space.modelId);
  assert.deepStrictEqual(ids({ query: "q" }), ["a"]);
  assert.deepStrictEqual(ids({ query: "q", model: "b" }), ["b"]);
  assert.deepStrictEqual(ids({ query: "q", models: ["b", "a"], model: "a" }), [
    "b",
    "a",
  ]);
  thrown(
    () => index.select({ query: "q", model: "c" }),
    RangeError,
    "unknown embedding model c; this world has: a, b",
  );
  thrown(
    () => new MultiModelVectorSearchIndex([]),
    RangeError,
    "needs a model",
  );
});

test("selectModels - a world without models knows only its one service", () => {
  const options = (extra: Partial<CloudflareSearchIndexOptions>) =>
    extra as CloudflareSearchIndexOptions;
  assert.strictEqual(
    selectModels(options({ embeddingService: service }), {
      query: "q",
      model: "default",
    }),
    undefined,
  );
  thrown(
    () =>
      selectModels(options({ embeddingService: service }), {
        query: "q",
        model: "x",
      }),
    RangeError,
    "unknown embedding model x; this world has: default",
  );
  thrown(
    () => selectModels(options({}), { query: "q", models: ["x"] }),
    RangeError,
    "this world has: none",
  );
  const models = [{ id: "m", dimensions: 2, service }];
  assert.strictEqual(
    selectModels(options({ embeddingModels: models }), {
      query: "q",
      model: "m",
    }),
    undefined,
  );
  const { index } = setup();
  assert.deepStrictEqual(
    selectModels(options({ vectorSearch: index }), {
      query: "q",
      model: "b",
    })?.map((space) => space.modelId),
    ["b"],
  );
});

test("MultiModelVectorSearchIndex - a repeated model is searched once", () => {
  const { index } = setup();
  assert.deepStrictEqual(
    index
      .select({ query: "q", models: ["b", "a", "b"] })
      .map((space) => space.modelId),
    ["b", "a"],
  );
});

test("MultiModelVectorSearchIndex - no empty upserts, no reads without the first index's", async () => {
  const calls: string[] = [];
  const recording = (name: string) => ({
    query: () => Promise.resolve([]),
    upsert: (entries: VectorSearchEntry[]) => {
      calls.push(`${name}:${entries.length}`);
      return Promise.resolve();
    },
    deleteByIds: () => Promise.resolve(),
    deleteAll: () => Promise.resolve(),
  });
  const index = new MultiModelVectorSearchIndex([
    { modelId: "a", service, index: recording("a") },
    { modelId: "b", service, index: recording("b") },
  ]);
  assert.strictEqual(index.getByIds, undefined);
  await index.upsert([entry("x", { a: [1, 0] })]);
  assert.deepStrictEqual(calls, ["a:1"]);
});
