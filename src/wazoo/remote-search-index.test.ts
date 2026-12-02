import { expect, test } from "bun:test";

import { createMockClient } from "./test-mock-client.ts";
import { RemoteSearchIndex } from "./remote-search-index.ts";

// --- RemoteSearchIndex tests ---

test("RemoteSearchIndex.search delegates to searchWorld", async () => {
  const { client, calls } = createMockClient({
    "/worlds/{worldId}/search": {
      results: [
        {
          subject: "http://example.com/s",
          predicate: "http://example.com/p",
          graph: "http://example.com/g",
          content: "hello world",
          score: 0.95,
        },
      ],
    },
  });

  const searchIndex = new RemoteSearchIndex(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  const result = await searchIndex.search({
    query: "hello",
    topK: 5,
    minScore: 0.5,
    include: {},
    exclude: {},
  });

  expect(calls.length).toStrictEqual(1);
  expect(calls[0].url).toStrictEqual("/worlds/{worldId}/search");
  expect(calls[0].body).toEqual({
    query: "hello",
    limit: 5,
    minScore: 0.5,
    filter: { include: {}, exclude: {} },
  });
  expect(result.results?.length).toStrictEqual(1);
  expect(result.results?.[0].subject).toStrictEqual("http://example.com/s");
  expect(result.results?.[0].text).toStrictEqual("hello world");
  expect(result.results?.[0].score).toStrictEqual(0.95);
  expect(result.results?.[0].graph).toStrictEqual("http://example.com/g");
});

test("RemoteSearchIndex.reindex delegates to reindexWorld", async () => {
  const { client, calls } = createMockClient({
    "/worlds/{worldId}/reindex": {
      ok: true,
      status: "completed",
      processedQuadCount: 3,
      chunkRowCount: 2,
    },
  });

  const searchIndex = new RemoteSearchIndex(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  const result = await searchIndex.reindex();

  expect(calls.length).toStrictEqual(1);
  expect(calls[0].url).toStrictEqual("/worlds/{worldId}/reindex");
  expect(result.processedQuadCount).toStrictEqual(3);
  expect(result.chunkRowCount).toStrictEqual(2);
});

test("RemoteSearchIndex.search throws on API error", async () => {
  const { client } = createMockClient({
    "/worlds/{worldId}/search": undefined,
  });

  const searchIndex = new RemoteSearchIndex(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  await expect(
    searchIndex.search({
      query: "test",
      include: {},
      exclude: {},
    }),
  ).rejects.toThrow("Search failed");
});
