import assert from "node:assert/strict";
import test from "node:test";
import type {
  EmbeddingModel,
  EmbeddingService,
} from "@wazootech/worlds-sdk/search-index/embedding-service";
import { modelKey } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { rejected } from "../../../test/thrown.ts";
import { CosineVectorize } from "./vector-search/cosine-vectorize.fake.ts";

/** TopicEmbedder puts 1 at index i when the text mentions topics[i]. */
class TopicEmbedder implements EmbeddingService {
  public constructor(
    private readonly dimensions: number,
    private readonly topics: string[],
  ) {}

  public embed(texts: string[]): Promise<Float32Array[]> {
    return Promise.resolve(
      texts.map((text) => {
        const vector = new Float32Array(this.dimensions);
        this.topics.forEach((topic, i) => {
          if (text.includes(topic)) vector[i] = 1;
        });
        // Keeps every vector non-zero, so cosine is defined.
        vector[this.dimensions - 1] = 0.01;
        return vector;
      }),
    );
  }
}

const model = (id: string, dimensions: number, topics: string[]) =>
  ({
    id,
    dimensions,
    service: new TopicEmbedder(dimensions, topics),
  }) satisfies EmbeddingModel;

// Two models share a width; the index is wider than all of them.
const MODELS = [
  model("fruit", 3, ["apple", "banana"]),
  model("animal", 5, ["zebra", "otter"]),
  model("fruit-twin", 3, ["banana", "apple"]),
];
const WORLD = "w_00000000-0000-4000-8000-0000000000a1";
const TEXTS = ["apple pie", "banana bread", "zebra crossing", "otter pool"];

async function createWorld() {
  const d1 = await createTestD1();
  const vectorize = new CosineVectorize(8);
  const sdk = await createCloudflareWorldsSdk({
    database: d1.database,
    worldId: WORLD,
    vectorize,
    vectorizeDimensions: 8,
    embeddingModels: MODELS,
  });
  await sdk.sparql({
    query: `INSERT DATA { ${TEXTS.map(
      (text, i) => `<urn:s${i}> <urn:text> "${text}" .`,
    ).join(" ")} }`,
  });
  const perModel = () =>
    MODELS.map(
      ({ id }) =>
        [...vectorize.vectors.values()].filter(
          (vector) => vector.metadata.model_key === modelKey(id),
        ).length,
    );
  return { sdk, d1, vectorize, perModel, dispose: () => d1.dispose() };
}

test("embeddingModels - each model's vectors sit apart, padded to the index", async () => {
  const world = await createWorld();
  try {
    assert.deepStrictEqual(world.perModel(), [4, 4, 4]);
    // worlds-api finds the chunks whose vectors to delete by this column.
    const { rows } = await world.d1.connection.execute<{ n: number }>({
      sql: "SELECT COUNT(*) AS n FROM chunks WHERE vector IS NOT NULL",
    });
    assert.strictEqual(Number(rows[0]!.n), 4);
    for (const vector of world.vectorize.vectors.values()) {
      assert.strictEqual(vector.values.length, 8);
      assert.strictEqual(vector.metadata.world_id, WORLD);
    }
  } finally {
    await world.dispose();
  }
});

test("embeddingModels - search picks models and names a sole model", async () => {
  const world = await createWorld();
  try {
    const one = await world.sdk.search({ query: "otter", model: "animal" });
    assert.strictEqual(one.mode, "hybrid");
    assert.strictEqual(one.results?.[0]?.subject, "urn:s3");
    assert.strictEqual(one.results?.[0]?.model, "animal");

    const semantic = await world.sdk.search({
      query: "zebras",
      model: "animal",
    });
    assert.strictEqual(semantic.mode, "semantic");
    assert.strictEqual(semantic.results?.[0]?.subject, "urn:s2");

    const both = await world.sdk.search({
      query: "apple",
      models: ["fruit", "animal"],
    });
    assert.strictEqual(both.results?.[0]?.subject, "urn:s0");
    assert.strictEqual(both.results?.[0]?.model, undefined);

    await rejected(
      () => world.sdk.search({ query: "apple", model: "missing" }),
      RangeError,
      "unknown embedding model missing; this world has: fruit, animal, fruit-twin",
    );
    await rejected(() => world.sdk.reindex({ model: "missing" }), RangeError);
  } finally {
    await world.dispose();
  }
});

test("embeddingModels - deleted facts leave every model's results, reindex drops their vectors", async () => {
  const world = await createWorld();
  try {
    await world.sdk.sparql({
      query: `DELETE DATA { <urn:s0> <urn:text> "apple pie" }`,
    });
    // As with one model, a delete leaves vectors that search drops; reindex removes them.
    const found = await world.sdk.search({
      query: "apple",
      models: ["fruit", "animal", "fruit-twin"],
    });
    assert.ok(found.results?.every((result) => result.subject !== "urn:s0"));
    await world.sdk.reindex({ model: "fruit" });
    assert.deepStrictEqual(world.perModel(), [3, 3, 3]);
  } finally {
    await world.dispose();
  }
});

test("embeddingModels - a model wider than the index is refused", async () => {
  const d1 = await createTestD1();
  try {
    await rejected(
      () =>
        createCloudflareWorldsSdk({
          database: d1.database,
          worldId: WORLD,
          vectorize: new CosineVectorize(4),
          vectorizeDimensions: 4,
          embeddingModels: [model("wide", 5, ["x"])],
        }),
      RangeError,
      "embedding model width 5 is wider than the Vectorize index (4)",
    );
  } finally {
    await d1.dispose();
  }
});
