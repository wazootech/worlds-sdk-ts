import assert from "node:assert/strict";
import test from "node:test";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { thrown } from "../../../../test/thrown.ts";
import { CosineVectorize } from "./cosine-vectorize.fake.ts";
import { MultiModelVectorSearchIndex } from "./multi-model-vector-search-index.ts";
import { VectorizeVectorSearchIndex } from "./vectorize-vector-search-index.ts";
import { vectorizeSearchIndex } from "./world-vectorize-index.ts";

const service = new FakeEmbeddingService(2);
const binding = new CosineVectorize(4);

test("vectorizeSearchIndex - without models, one index as before", () => {
  for (const embeddingModels of [undefined, []]) {
    const index = vectorizeSearchIndex(binding, "w", { embeddingModels });
    assert.ok(index instanceof VectorizeVectorSearchIndex);
  }
});

test("vectorizeSearchIndex - one space per model, padded to the index width", async () => {
  const index = vectorizeSearchIndex(binding, "w", {
    embeddingModels: [
      { id: "a", dimensions: 2, service },
      { id: "b", dimensions: 4, service },
    ],
    vectorizeDimensions: 4,
  });
  assert.ok(index instanceof MultiModelVectorSearchIndex);
  assert.deepStrictEqual(
    index.spaces.map((space) => space.modelId),
    ["a", "b"],
  );
  await index.upsert([
    {
      id: "x",
      vector: new Float32Array([1, 0]),
      metadata: {},
      vectors: {
        a: new Float32Array([1, 0]),
        b: new Float32Array([0, 0, 0, 1]),
      },
    },
  ]);
  assert.ok(
    [...binding.vectors.values()].every((vector) => vector.values.length === 4),
  );
});

test("vectorizeSearchIndex - refuses bad model lists", () => {
  thrown(
    () =>
      vectorizeSearchIndex(binding, "w", {
        embeddingModels: [
          { id: "a", dimensions: 2, service },
          { id: "a", dimensions: 2, service },
        ],
      }),
    RangeError,
  );
  thrown(
    () =>
      vectorizeSearchIndex(binding, "w", {
        embeddingModels: [{ id: "a", dimensions: 2, service }],
        embeddingService: service,
      }),
    RangeError,
    "set embeddingService or embeddingModels, not both",
  );
  thrown(
    () =>
      vectorizeSearchIndex(binding, "w", {
        embeddingModels: [{ id: "a", dimensions: 1537, service }],
      }),
    RangeError,
    "wider than the Vectorize index (1536)",
  );
});
