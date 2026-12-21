import assert from "node:assert/strict";
import test from "node:test";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { thrown } from "../../../test/thrown.ts";
import type { CloudflareSearchIndexOptions } from "./cloudflare-search-index-options.ts";
import { toProjectionOptions } from "./project-search-chunks-options.ts";
import type { ProjectSearchChunksOptions } from "./project-search-chunks-options.ts";
import { searchModelVectors, selectModels } from "./search-model-vectors.ts";
import {
  FakeVectorSearchIndex,
  MultiModelVectorSearchIndex,
} from "./vector-search/mod.ts";

const service = new FakeEmbeddingService(2);
const failing: EmbeddingService = {
  embed: () => Promise.reject(new Error("offline")),
};
const options = (extra: Partial<CloudflareSearchIndexOptions>) =>
  extra as CloudflareSearchIndexOptions;

/** keepsEveryFact answers keepStoredHits as if D1 stored every hit's fact. */
const keepsEveryFact = {
  execute: ({ args }: { args?: unknown[] }) =>
    Promise.resolve({
      rows: (JSON.parse(String(args?.[0])) as unknown[]).map((_, position) => ({
        position,
      })),
    }),
} as unknown as CloudflareSearchIndexOptions["connection"];

test("searchModelVectors - a world without models returns one unnamed list", async () => {
  assert.deepStrictEqual(
    await searchModelVectors(options({}), { query: "q" }, 5),
    [{ hits: [] }],
  );
});

test("searchModelVectors - a failing model warns and comes back empty", async () => {
  const good = new FakeVectorSearchIndex();
  await good.upsert([
    { id: "x", vector: new Float32Array([1, 0]), metadata: { subject: "s" } },
  ]);
  const vectorSearch = new MultiModelVectorSearchIndex([
    { modelId: "bad", service: failing, index: new FakeVectorSearchIndex() },
    { modelId: "good", service, index: good },
  ]);
  const warnings: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args[0]);
  try {
    const lists = await searchModelVectors(
      options({ vectorSearch, connection: keepsEveryFact }),
      { query: "q", models: ["bad", "good"] },
      5,
    );
    assert.deepStrictEqual(
      lists.map((list) => [list.modelId, list.hits.map((hit) => hit.id)]),
      [
        ["bad", []],
        ["good", ["x"]],
      ],
    );
  } finally {
    console.warn = warn;
  }
  assert.deepStrictEqual(warnings, [
    "[Search Warning] vector query failed; falling back to keyword-only",
  ]);
});

test("selectModels - names every configured model when one is unknown", () => {
  const embeddingModels = [
    { id: "a", dimensions: 2, service },
    { id: "b", dimensions: 2, service },
  ];
  thrown(
    () =>
      selectModels(options({ embeddingModels }), { query: "q", model: "c" }),
    RangeError,
    "unknown embedding model c; this world has: a, b",
  );
});

test("toProjectionOptions - refuses both an embeddingService and embeddingModels", () => {
  thrown(
    () =>
      toProjectionOptions({
        embeddingService: service,
        embeddingModels: [{ id: "a", dimensions: 2, service }],
      } as unknown as ProjectSearchChunksOptions),
    RangeError,
    "set embeddingService or embeddingModels, not both",
  );
});
