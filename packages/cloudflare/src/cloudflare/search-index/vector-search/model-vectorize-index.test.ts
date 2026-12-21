import assert from "node:assert/strict";
import test from "node:test";
import { rejected, thrown } from "../../../../test/thrown.ts";
import { CosineVectorize } from "./cosine-vectorize.fake.ts";
import {
  MODEL_KEY_PROPERTY,
  modelVectorizeIndex,
} from "./model-vectorize-index.ts";

const KEY = "m00000000000ab";

function setup(dimensions = 2) {
  const shared = new CosineVectorize(4);
  const index = modelVectorizeIndex(shared, {
    modelKey: KEY,
    dimensions,
    indexDimensions: 4,
  });
  return { shared, index };
}

test("modelVectorizeIndex - pads, tags and suffixes what it writes", async () => {
  const { shared, index } = setup();
  await index.upsert([
    { id: "v.a", values: [1, 2], metadata: { world_id: "w" } },
  ]);
  assert.deepStrictEqual(
    [...shared.vectors.entries()],
    [
      [
        `v.a.${KEY}`,
        {
          values: [1, 2, 0, 0],
          metadata: { world_id: "w", [MODEL_KEY_PROPERTY]: KEY },
        },
      ],
    ],
  );
});

test("modelVectorizeIndex - queries only its own model, with plain ids", async () => {
  const { shared, index } = setup();
  await index.upsert([{ id: "v.a", values: [1, 0] }]);
  await shared.upsert([
    {
      id: "other",
      values: [1, 0, 0, 0],
      metadata: { [MODEL_KEY_PROPERTY]: "x" },
    },
  ]);
  const result = await index.query([1, 0], { topK: 10 });
  assert.deepStrictEqual(
    result.matches.map((match) => [match.id, match.score]),
    [["v.a", 1]],
  );
});

test("modelVectorizeIndex - reads back its own width and deletes its own ids", async () => {
  const { shared, index } = setup();
  await index.upsert([{ id: "v.a", values: [3, 4] }]);
  assert.deepStrictEqual(await index.getByIds!(["v.a", "v.none"]), [
    { id: "v.a", values: [3, 4] },
  ]);
  await index.deleteByIds(["v.a"]);
  assert.strictEqual(shared.vectors.size, 0);
});

test("modelVectorizeIndex - deleting by metadata reaches the shared index", async () => {
  const { shared, index } = setup();
  await index.upsert([
    { id: "v.a", values: [1, 0], metadata: { world_id: "w" } },
  ]);
  await index.deleteByMetadataFilter!({ filter: { world_id: "w" } });
  assert.strictEqual(shared.vectors.size, 0);
});

test("modelVectorizeIndex - refuses a wrong width and a too-wide model", async () => {
  const { index } = setup();
  await rejected(
    () => index.upsert([{ id: "v", values: [1, 2, 3] }]),
    RangeError,
    "vector length 3 does not match the model width 2",
  );
  thrown(
    () =>
      modelVectorizeIndex(new CosineVectorize(4), {
        modelKey: KEY,
        dimensions: 5,
        indexDimensions: 4,
      }),
    RangeError,
    "embedding model width 5 is wider than the Vectorize index (4)",
  );
});

test("modelVectorizeIndex - leaves out reads and metadata deletes the binding lacks", () => {
  const index = modelVectorizeIndex(
    {
      query: () => Promise.resolve({ matches: [], count: 0 }),
      upsert: () => Promise.resolve(),
      deleteByIds: () => Promise.resolve(),
    },
    { modelKey: KEY, dimensions: 2, indexDimensions: 4 },
  );
  assert.strictEqual(index.getByIds, undefined);
  assert.strictEqual(index.deleteByMetadataFilter, undefined);
});

test("modelVectorizeIndex - a model as wide as the index needs no padding", async () => {
  const shared = new CosineVectorize(4);
  const index = modelVectorizeIndex(shared, {
    modelKey: KEY,
    dimensions: 4,
    indexDimensions: 4,
  });
  await index.upsert([
    { id: "v", values: [1, 2, 3, 4], metadata: { world_id: "w" } },
  ]);
  assert.deepStrictEqual([...shared.vectors.values()][0]!.values, [1, 2, 3, 4]);
  const other = await index.query([1, 2, 3, 4], { filter: { world_id: "x" } });
  assert.deepStrictEqual(other.matches, []);
  const own = await index.query([1, 2, 3, 4], { filter: { world_id: "w" } });
  assert.deepStrictEqual(
    own.matches.map((match) => match.id),
    ["v"],
  );
});
