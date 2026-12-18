import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { IdbChunkStore, SearchChunkRecord } from "./idb-chunk-store.ts";
import { IndexeddbSearchIndex } from "./indexeddb-search-index.ts";
import { wholeLiteral } from "./idb-test-support.ts";
import { RRF_K } from "./rrf-fusion.ts";

// The score a search result carries depends on which branches matched: the
// RRF sum when both did, otherwise the one branch's own score. minScore
// filters that score (issue #30).

/** chunk builds a chunk record; `vector` is set only for embedded chunks. */
function chunk(
  id: number,
  value: string,
  vector?: number[],
): SearchChunkRecord {
  return {
    id,
    quad_id: `q${id}`,
    subject: `urn:s${id}`,
    predicate: "urn:p",
    graph: "urn:g",
    value,
    fts_value: value.toLowerCase(),
    vector,
  };
}

/** createIndex builds a search index over fixed chunks and a fixed query vector. */
function createIndex(
  chunks: SearchChunkRecord[],
  queryVector?: number[],
): IndexeddbSearchIndex {
  const chunkStore = {
    getAllChunks: () => Promise.resolve(chunks),
  } as unknown as IdbChunkStore;
  const embeddingService: EmbeddingService | undefined = queryVector
    ? { embed: () => Promise.resolve([queryVector]) }
    : undefined;
  return new IndexeddbSearchIndex({
    chunkStore,
    textSplitter: wholeLiteral,
    embeddingService,
    vectorDimensions: queryVector?.length,
  });
}

/** search runs a query with an optional minScore and returns subject/score pairs. */
async function search(
  index: IndexeddbSearchIndex,
  query: string,
  minScore?: number,
): Promise<Array<[string, number]>> {
  const request = { query, minScore };
  const { results } = await index.search(request);
  return (results ?? []).map((result) => [result.subject, result.score]);
}

test("vector-only results carry their cosine score", async () => {
  // No chunk contains "the", so only the vector branch matches.
  const index = createIndex([chunk(1, "apple pie", [1, 0])], [1, 0]);
  assert.deepStrictEqual(await search(index, "the"), [["urn:s1", 1]]);
});

test("a query of only stopwords still searches its words, as SQL stores do", async () => {
  const index = createIndex([chunk(1, "the end"), chunk(2, "banana")]);
  const results = await search(index, "the");
  assert.deepStrictEqual(
    results.map(([subject]) => subject),
    ["urn:s1"],
  );
});

test("vector-only results survive a positive minScore", async () => {
  const index = createIndex(
    [chunk(1, "apple pie", [1, 0]), chunk(2, "banana", [1, 1])],
    [1, 0],
  );
  const results = await search(index, "the", 0.9);
  assert.deepStrictEqual(results, [["urn:s1", 1]]);
});

test("keyword-only results carry their TF-IDF score", async () => {
  const index = createIndex([chunk(1, "apple pie"), chunk(2, "banana")]);
  const results = await search(index, "apple");
  assert.deepStrictEqual(results.length, 1);
  assert.deepStrictEqual(results[0]![0], "urn:s1");
  assert.ok(results[0]![1] > 0);
});

test("hybrid results carry the RRF sum, and minScore filters it", async () => {
  const index = createIndex(
    [chunk(1, "apple pie", [1, 0]), chunk(2, "apple", [0, 1])],
    [1, 0],
  );
  const both = 1 / (RRF_K + 1) + 1 / (RRF_K + 1);
  const results = await search(index, "pie");
  assert.deepStrictEqual(results, [["urn:s1", both]]);
  assert.deepStrictEqual(await search(index, "pie", both + 0.001), []);
});
