import { afterAll, beforeAll, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { WorldsSdkInterface } from "@/client/client.ts";
import { createWazooSdk } from "./create-wazoo-sdk.ts";

// The other tests here mock the client, so they cannot see a request the API
// would not understand. These send real requests through @wazootech/worlds-client.

const hit = {
  id: "stable-id",
  subject: "http://example.com/s",
  predicate: "http://example.com/p",
  content: "hello",
  score: 0.9,
  scoreType: "rrf",
};

const requests: Array<{ path: string; body: unknown }> = [];
const server = createServer((req, res) => {
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", () => {
    requests.push({ path: req.url ?? "", body: text && JSON.parse(text) });
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(
        req.url?.endsWith("/search")
          ? { results: [hit], mode: "hybrid" }
          : { head: {}, boolean: true },
      ),
    );
  });
});

let sdk: WorldsSdkInterface;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  sdk = createWazooSdk({
    baseUrl: `http://127.0.0.1:${port}`,
    token: "test-token",
    worldId: "w_test",
  });
});

afterAll(() => {
  server.close();
});

test("search sends topK as limit, and the filters, to the world's URL", async () => {
  requests.length = 0;
  const response = await sdk.search({
    query: "hello",
    topK: 5,
    include: { graphs: ["http://example.com/g"] },
  });

  expect(requests).toEqual([
    {
      path: "/worlds/w_test/search",
      body: {
        query: "hello",
        limit: 5,
        filter: { include: { graphs: ["http://example.com/g"] } },
      },
    },
  ]);
  expect(response.mode).toBe("hybrid");
  expect(response.results?.[0]?.id).toBe("stable-id");
  expect(response.results?.[0]?.scoreType).toBe("rrf");
});

test("search never asks for more results than the API accepts", async () => {
  requests.length = 0;
  await sdk.search({ query: "hello", topK: 500 });
  expect(requests[0].body).toMatchObject({ limit: 100 });
});

test("sparql is sent to the world's URL", async () => {
  requests.length = 0;
  await sdk.sparql({ query: "ASK { ?s ?p ?o }" });
  expect(requests[0].path).toBe("/worlds/w_test/sparql");
});
