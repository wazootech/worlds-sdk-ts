import assert from "node:assert/strict";
import test from "node:test";
import type {
  SearchRequest,
  SearchResponse,
  SearchResult,
} from "@wazootech/worlds-sdk/search-index";
import type { RerankingModel } from "ai";
import type {
  RerankingModelV3,
  RerankingModelV3CallOptions,
} from "@ai-sdk/provider";
import { createSearchWorldTool, SearchToolInput } from "../src/search.ts";

/**
 * A minimal search-result fixture: the SDK's SearchResult contract is
 * { id, subject, predicate, graph, text, score, scoreType? }.
 */
function searchResult(id: string, text: string, score: number): SearchResult {
  return {
    id,
    subject: `urn:ex:${id}`,
    predicate: "schema:name",
    graph: "urn:ex:g",
    text,
    score,
  };
}

/**
 * A mock reranking model implementing the AI SDK's RerankingModelV3 provider
 * interface. `order` lists document indices in descending relevance; `scores`
 * pairs with `order` positionally. The mock records the documents and query it
 * was called with so tests can assert what the reranker actually saw.
 */
function mockRerankModel(
  order: number[],
  scores: number[],
): {
  model: RerankingModel;
  calls: Array<{
    documents: string[];
    query: string;
    topN: number | undefined;
  }>;
} {
  const calls: Array<{
    documents: string[];
    query: string;
    topN: number | undefined;
  }> = [];
  const v3: RerankingModelV3 = {
    specificationVersion: "v3",
    provider: "test",
    modelId: "test-reranker",
    doRerank: (options: RerankingModelV3CallOptions) => {
      const documents =
        options.documents.type === "text"
          ? options.documents.values
          : options.documents.values.map((v) => JSON.stringify(v));
      calls.push({ documents, query: options.query, topN: options.topN });
      return Promise.resolve({
        ranking: order.map((index, i) => ({
          index,
          relevanceScore: scores[i] ?? 0,
        })),
      });
    },
  };
  return { model: v3 as RerankingModel, calls };
}

/** A mock Worlds SDK search surface that records incoming requests. */
function mockSearchClient(results: SearchResult[]): {
  client: Parameters<typeof createSearchWorldTool>[0];
  requests: Array<Record<string, unknown>>;
} {
  const requests: Array<Record<string, unknown>> = [];
  const client = {
    search: (request: SearchRequest) => {
      requests.push({ ...request });
      return Promise.resolve({ results } satisfies SearchResponse);
    },
  };
  return {
    client: client as Parameters<typeof createSearchWorldTool>[0],
    requests,
  };
}

/** The rerank path annotates each result with its cross-encoder score. */
interface RerankedSearchResult extends SearchResult {
  rerankScore?: number;
}

function resultIds(res: {
  data?: { results?: Array<{ id: string }> };
}): string[] {
  return (res.data?.results ?? []).map((r) => r.id);
}

test("searchWorld passes the raw response through when no rerank option is given", async () => {
  const { client, requests } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
  ]);
  const searchTool = createSearchWorldTool(client);
  const res = (await searchTool.execute!(
    { query: "hello" },
    { toolCallId: "r0", messages: [], context: {} },
  )) as { success: boolean; data?: SearchResponse; warning?: string };
  assert.deepStrictEqual(res.success, true);
  assert.deepStrictEqual(res.data, {
    results: [searchResult("a", "a-doc", 0.9), searchResult("b", "b-doc", 0.5)],
  });
  assert.deepStrictEqual(res.warning, undefined);
  // Without a topK, the tool asks for 10 results, not the index's own 100.
  assert.deepStrictEqual(requests, [{ query: "hello", topK: 10 }]);
});

test("searchWorld reranks and annotates results when configured", async () => {
  const { client } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
    searchResult("c", "c-doc", 0.3),
  ]);
  const { model, calls } = mockRerankModel([2, 0, 1], [0.95, 0.6, 0.2]);
  const searchTool = createSearchWorldTool(client, { rerank: { model } });
  const res = (await searchTool.execute!(
    { query: "who works here" },
    { toolCallId: "r1", messages: [], context: {} },
  )) as {
    success: boolean;
    data?: { results?: RerankedSearchResult[] };
  };
  assert.deepStrictEqual(res.success, true);
  assert.deepStrictEqual(resultIds(res), ["c", "a", "b"]);
  assert.deepStrictEqual(
    (res.data?.results ?? []).map((r) => r.rerankScore),
    [0.95, 0.6, 0.2],
  );
  // The reranker saw the literal texts as documents, plus the query.
  assert.deepStrictEqual(calls.length, 1);
  assert.deepStrictEqual(calls[0].documents, ["a-doc", "b-doc", "c-doc"]);
  assert.deepStrictEqual(calls[0].query, "who works here");
});

test("searchWorld cuts results to topN after reranking", async () => {
  const { client } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
    searchResult("c", "c-doc", 0.3),
  ]);
  const { model } = mockRerankModel([1, 2], [0.8, 0.7]);
  const searchTool = createSearchWorldTool(client, {
    rerank: { model, topN: 2 },
  });
  const res = (await searchTool.execute!(
    { query: "q" },
    { toolCallId: "r2", messages: [], context: {} },
  )) as { success: boolean; data?: SearchResponse };
  assert.deepStrictEqual(res.success, true);
  assert.deepStrictEqual(resultIds(res), ["b", "c"]);
});

test("searchWorld recalls generously via topK when rerank.recall is set", async () => {
  const { client, requests } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
  ]);
  const { model, calls } = mockRerankModel([0, 1], [1, 0.4]);
  const searchTool = createSearchWorldTool(client, {
    rerank: { model, recall: 25 },
  });
  await searchTool.execute!(
    { query: "q" },
    { toolCallId: "r3", messages: [], context: {} },
  );
  // Recall topK is injected into the search request; filters pass through.
  assert.deepStrictEqual(requests, [{ query: "q", topK: 25 }]);
  assert.deepStrictEqual(calls.length, 1);
});

test("searchWorld falls back to un-reranked results when the reranker fails", async () => {
  const { client } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
  ]);
  const failing: RerankingModelV3 = {
    specificationVersion: "v3",
    provider: "test",
    modelId: "failing-reranker",
    doRerank: () => Promise.reject(new Error("reranker outage")),
  };
  const searchTool = createSearchWorldTool(client, {
    rerank: { model: failing as RerankingModel },
  });
  const res = (await searchTool.execute!(
    { query: "q" },
    { toolCallId: "r4", messages: [], context: {} },
  )) as { success: boolean; data?: SearchResponse; warning?: string };
  // Graceful degradation: the tool call still succeeds, ordering is
  // un-reranked, and a non-fatal warning explains what happened.
  assert.deepStrictEqual(res.success, true);
  assert.deepStrictEqual(resultIds(res), ["a", "b"]);
  assert.deepStrictEqual(
    res.warning,
    "rerank failed; returning un-reranked results: reranker outage",
  );
});

test("searchWorld skips the rerank call for short result sets", async () => {
  const { client } = mockSearchClient([searchResult("a", "a-doc", 0.9)]);
  const { model, calls } = mockRerankModel([0], [1]);
  const searchTool = createSearchWorldTool(client, { rerank: { model } });
  const res = (await searchTool.execute!(
    { query: "q" },
    { toolCallId: "r5", messages: [], context: {} },
  )) as { success: boolean; data?: SearchResponse; warning?: string };
  assert.deepStrictEqual(res.success, true);
  assert.deepStrictEqual(calls.length, 0);
  assert.deepStrictEqual(resultIds(res), ["a"]);
  assert.deepStrictEqual(res.warning, undefined);
});

test("searchWorld input schema exposes topK/minScore to callers", () => {
  const parsed = SearchToolInput.parse({
    query: "q",
    topK: 10,
    minScore: 0.5,
    include: { predicates: ["schema:name"] },
  });
  assert.deepStrictEqual(parsed.topK, 10);
  assert.deepStrictEqual(parsed.minScore, 0.5);
  assert.deepStrictEqual(parsed.include, { predicates: ["schema:name"] });
});

test("searchWorld passes topK/minScore through to the SDK request", async () => {
  const { client, requests } = mockSearchClient([
    searchResult("a", "a-doc", 0.9),
    searchResult("b", "b-doc", 0.5),
  ]);
  const searchTool = createSearchWorldTool(client);
  await searchTool.execute!(
    { query: "q", topK: 10, minScore: 0.5 },
    { toolCallId: "r6", messages: [], context: {} },
  );
  assert.deepStrictEqual(requests, [{ query: "q", topK: 10, minScore: 0.5 }]);
});

test("searchWorld's schema caps topK at 100, as the hosted API does", () => {
  for (const topK of [1, 100]) {
    assert.ok(SearchToolInput.safeParse({ query: "q", topK }).success);
  }
  for (const topK of [0, -1, 1.5, 101, 1_000_000]) {
    assert.equal(
      SearchToolInput.safeParse({ query: "q", topK }).success,
      false,
    );
  }
});
