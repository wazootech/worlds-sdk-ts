import assert from "node:assert/strict";
import test from "node:test";
import type { z } from "zod";
import type {
  SparqlRequest,
  SparqlResponse,
} from "@wazootech/worlds-sdk/sparql-engine";
import { createExecuteSparqlTool } from "../src/sparql.ts";

const QUERY = "SELECT * WHERE { ?s ?p ?o } LIMIT 1";

/** sent runs the tool once and returns the request the client received. */
async function sent(input: {
  query: string;
  timeoutMs?: number;
}): Promise<SparqlRequest | undefined> {
  let received: SparqlRequest | undefined;
  const tool = createExecuteSparqlTool({
    sparql: (request: SparqlRequest) => {
      received = request;
      return Promise.resolve({ kind: "void" } as SparqlResponse);
    },
  });
  await tool.execute!(input, { toolCallId: "t", messages: [], context: {} });
  return received;
}

test("executeSparql lowers a timeout above 5000 ms to 5000 ms", async () => {
  const request = await sent({ query: QUERY, timeoutMs: 600_000 });
  assert.deepStrictEqual(request, { query: QUERY, timeoutMs: 5000 });
});

test("executeSparql keeps a timeout of 5000 ms or less", async () => {
  for (const timeoutMs of [1, 4999, 5000]) {
    const request = await sent({ query: QUERY, timeoutMs });
    assert.deepStrictEqual(request, { query: QUERY, timeoutMs });
  }
});

test("executeSparql adds no timeout when the model sets none", async () => {
  assert.deepStrictEqual(await sent({ query: QUERY }), { query: QUERY });
});

test("executeSparql's schema refuses a timeout that isn't a positive integer", () => {
  const tool = createExecuteSparqlTool({
    sparql: () => Promise.resolve({ kind: "void" } as SparqlResponse),
  });
  const schema = tool.inputSchema as z.ZodType;
  for (const timeoutMs of [0, -1, 1.5]) {
    assert.equal(schema.safeParse({ query: QUERY, timeoutMs }).success, false);
  }
  assert.ok(schema.safeParse({ query: QUERY, timeoutMs: 60_000 }).success);
});
