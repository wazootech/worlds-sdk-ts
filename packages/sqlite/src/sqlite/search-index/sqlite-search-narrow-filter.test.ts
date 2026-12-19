import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import {
  checkNarrowFilters,
  narrowFilterFacts,
} from "@wazootech/worlds-sdk/testing";
import { createSqliteWorldsSdk } from "../create-sqlite-sdk.ts";

/** failuresOf checks narrow filters on a new database, with or without vectors. */
async function failuresOf(vectors: boolean, query: string): Promise<string[]> {
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    ...(vectors
      ? { embeddingService: new FakeEmbeddingService(), vectorDimensions: 32 }
      : { loadVectorExtension: false }),
  });
  try {
    await sdk.import({
      source: { kind: "quads", quads: [...narrowFilterFacts] },
    });
    return await checkNarrowFilters(sdk, query);
  } finally {
    sdk.close();
  }
}

test("search - a narrow filter finds keyword matches outside the top results", async () => {
  assertEquals(await failuresOf(false, "bagels"), []);
});

test("search - a narrow filter finds vector matches outside the top results", async () => {
  assertEquals(await failuresOf(true, "bagels"), []);
  assertEquals(await failuresOf(true, "breakfast"), []);
});
