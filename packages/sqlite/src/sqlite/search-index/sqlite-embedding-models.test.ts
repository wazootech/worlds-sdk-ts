import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { assertEquals, assertRejects } from "@std/assert";
import type {
  EmbeddingModel,
  EmbeddingService,
} from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createSqliteWorldsSdk } from "../create-sqlite-sdk.ts";
import { vectorTableFor } from "./sqlite-vector-tables.ts";
import { SqliteConnectionDriver } from "../sqlite-connection-driver.ts";
import { SqliteSearchIndex } from "./sqlite-search-index.ts";
import { SqliteSearchQueryBuilder } from "./sqlite-search-query-builder.ts";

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
        // Keeps every vector non-zero, so cosine distance is defined.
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

// Two models share a width, so each needs a table of its own.
const MODELS = [
  model("fruit", 3, ["apple", "banana"]),
  model("animal", 5, ["zebra", "otter"]),
  model("fruit-twin", 3, ["banana", "apple"]),
];

const TEXTS = ["apple pie", "banana bread", "zebra crossing", "otter pool"];

async function createWorld() {
  const db = new DatabaseSync(":memory:", { allowExtension: true });
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    db,
    embeddingModels: MODELS,
  });
  await sdk.sparql({
    query: `INSERT DATA { ${TEXTS.map(
      (text, i) => `<urn:s${i}> <urn:text> "${text}" .`,
    ).join(" ")} }`,
  });
  const count = (table: string) =>
    Number(
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number })
        .n,
    );
  const counts = () => MODELS.map((entry) => count(vectorTableFor(entry.id)));
  return { sdk, counts };
}

test("embeddingModels - one vec0 table per model, repeated widths included", async () => {
  const { sdk, counts } = await createWorld();
  try {
    assertEquals(counts(), [4, 4, 4]);
  } finally {
    sdk.close();
  }
});

test("embeddingModels - search names its model and scores on the RRF scale", async () => {
  const { sdk } = await createWorld();
  try {
    const one = await sdk.search({ query: "otter", model: "animal", topK: 4 });
    assertEquals(one.mode, "hybrid");
    assertEquals(one.results?.[0]?.subject, "urn:s3");
    assertEquals(one.results?.[0]?.model, "animal");
    for (const result of one.results ?? []) {
      assertEquals(result.scoreType, "rrf");
      assertEquals(result.score > 0 && result.score <= 1, true);
    }

    const both = await sdk.search({
      query: "apple",
      models: ["fruit", "animal"],
    });
    assertEquals(both.results?.[0]?.subject, "urn:s0");
    assertEquals(both.results?.[0]?.model, undefined);

    const none = await sdk.search({ query: "apple", minScore: 1.01 });
    assertEquals(none.results, []);
  } finally {
    sdk.close();
  }
});

test("embeddingModels - an unknown model is an error", async () => {
  const { sdk } = await createWorld();
  try {
    await assertRejects(
      () => sdk.search({ query: "apple", model: "missing" }),
      RangeError,
      "unknown embedding model missing",
    );
    await assertRejects(() => sdk.reindex({ model: "missing" }), RangeError);
  } finally {
    sdk.close();
  }
});

test("embeddingModels - deletes and reindex cover every table", async () => {
  const { sdk, counts } = await createWorld();
  try {
    await sdk.sparql({
      query: `DELETE DATA { <urn:s0> <urn:text> "apple pie" }`,
    });
    assertEquals(counts(), [3, 3, 3]);
    await sdk.reindex({ model: "animal" });
    assertEquals(counts(), [3, 3, 3]);
  } finally {
    sdk.close();
  }
});

test("embeddingModels - widths past sqlite-vec's 8192 are refused", async () => {
  await assertRejects(
    () =>
      createSqliteWorldsSdk({
        path: ":memory:",
        embeddingModels: [model("huge", 8193, ["x"])],
      }),
    RangeError,
  );
});

test("embeddingModels - without sqlite-vec, search is keyword-only", async () => {
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    loadVectorExtension: false,
    embeddingModels: MODELS,
  });
  try {
    await sdk.sparql({
      query: `INSERT DATA { <urn:s0> <urn:text> "apple pie" }`,
    });
    const search = await sdk.search({ query: "apple", model: "animal" });
    assertEquals(search.mode, "keyword");
    assertEquals(search.results?.[0]?.model, undefined);
  } finally {
    sdk.close();
  }
});

test("SqliteSearchIndex - reindex needs a textSplitter", async () => {
  const db = new DatabaseSync(":memory:");
  const connection = new SqliteConnectionDriver(db, { vectorSupported: false });
  const index = new SqliteSearchIndex({
    connection,
    searchQueryBuilder: new SqliteSearchQueryBuilder(4),
  });
  await assertRejects(
    () => index.reindex(),
    Error,
    "SqliteSearchIndex reindex requires textSplitter in SqliteSearchIndexOptions",
  );
});
