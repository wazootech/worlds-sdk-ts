// Loads every export of the installed package and uses the main ones, then
// prints what it saw as one line of JSON. check-package.ts runs this same file
// on Node.js, Bun and Deno and compares the lines, so it uses only syntax and
// globals that all three have.
//
// Usage: <runtime> package-probe.mjs <package specifier> <subpath,subpath,…>
import { deepStrictEqual, ok } from "node:assert/strict";
import { createServer } from "node:http";
import process from "node:process";

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}

const { hashQuad } = await import(`${base}/quad-store`);
const { createMemoryWorldsSdk } = await import(`${base}/memory`);
const { runParitySuite } = await import(`${base}/testing`);
const { AiSdkEmbeddingService } = await import(`${base}/ai-sdk`);
const { createWazooSdk } = await import(`${base}/wazoo`);

const sdk = createMemoryWorldsSdk();
await sdk.import({
  source: {
    kind: "serialized",
    contentType: "text/turtle",
    data: '@prefix : <https://example.org/> . :alice :bio "Explores caves" ; :age 41 .',
  },
});
const search = await sdk.search({ query: "explores" });
const sparql = await sdk.sparql({
  query: "SELECT ?p ?o WHERE { ?s ?p ?o } ORDER BY ?p",
});
const { quads } = await sdk.export({ format: { kind: "quads" } });
const quadIds = quads.map(hashQuad).sort();

// The harness that storage packages test themselves with, on its own reference.
const parity = await runParitySuite({
  reference: createMemoryWorldsSdk,
  candidate: createMemoryWorldsSdk,
});
ok(parity.ok, JSON.stringify(parity.results));

const embeddings = await new AiSdkEmbeddingService({
  model: {
    specificationVersion: "v3",
    provider: "test",
    modelId: "test",
    maxEmbeddingsPerCall: 10,
    supportsParallelCalls: false,
    doEmbed: ({ values }) =>
      Promise.resolve({
        embeddings: values.map((value) => [value.length]),
        warnings: [],
      }),
  },
}).embed(["a", "bcd"]);

/** hostedRequests returns what `/wazoo` sends to a local stand-in for the API. */
async function hostedRequests() {
  const requests = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, url, headers } = request;
    requests.push([method, url, headers.authorization, JSON.parse(body)]);
    const result = url.endsWith("/search")
      ? { results: [], mode: "keyword" }
      : { head: {}, boolean: true };
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(result));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const hosted = createWazooSdk({ baseUrl, token: "t", worldId: "w" });
  const found = await hosted.search({ query: "caves", topK: 5 });
  const asked = await hosted.sparql({ query: "ASK { ?s ?p ?o }" });
  deepStrictEqual([found.mode, asked.data.boolean], ["keyword", true]);
  server.closeAllConnections();
  server.close();
  return requests;
}

// `/wazoo` does not work on Deno yet, because `@wazootech/worlds-client` does
// not (wazootech/worlds-client-ts#42). Remove this condition once it does.
if (!process.versions.deno) {
  deepStrictEqual(await hostedRequests(), [
    [
      "POST",
      "/worlds/w/search",
      "Bearer t",
      { query: "caves", limit: 5, filter: {} },
    ],
    ["POST", "/worlds/w/sparql", "Bearer t", { query: "ASK { ?s ?p ?o }" }],
  ]);
}

console.log(
  JSON.stringify({ exports, search, sparql, quadIds, parity, embeddings }),
);
