import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";

type Sdk = Awaited<ReturnType<typeof createCloudflareWorldsSdk>>;

/** NESTED is a pattern with a repeat inside a repeat, on a longer text. */
const NESTED =
  'REGEX("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!", "^(a+)+$")';

let substrate: TestD1;
let sdk: Sdk;

before(async () => {
  substrate = await createTestD1();
  sdk = await createCloudflareWorldsSdk({ database: substrate.database });
  await sdk.sparql({
    query:
      'INSERT DATA { <urn:a> <urn:name> "Ann" . <urn:b> <urn:name> "Bob" }',
  });
});

after(() => substrate.dispose());

async function names(query: string): Promise<string[]> {
  const response = await sdk.sparql({ query });
  assert.equal(response.kind, "select");
  if (response.kind !== "select") return [];
  return response.data.results.bindings.map((row) => String(row.name?.value));
}

test("REGEX and REPLACE work on stored data", async () => {
  const found = await names(
    `SELECT ?name { ?s <urn:name> ?full FILTER(REGEX(?full, "^a", "i"))
      BIND(REPLACE(?full, "(n+)$", "<$1>") AS ?name) }`,
  );
  assert.deepEqual(found, ["A<nn>"]);
});

test("a nested pattern is answered in a query and in updates", async () => {
  const where = `?s <urn:name> ?name FILTER(${NESTED})`;
  assert.deepEqual(await names(`SELECT ?name { ${where} }`), []);
  const query = `DELETE { ?s <urn:name> ?name } WHERE { ${where} }`;
  await sdk.sparql({ query });
  await sdk.sparql({ query, provenance: { writer: "someone" } });
  assert.equal((await names("SELECT ?name { ?s <urn:name> ?name }")).length, 2);
});

test("a pattern that isn't supported fails the query with a reason", async () => {
  const query =
    'SELECT ?name { ?s <urn:name> ?name FILTER(REGEX(?name, "(?=A)")) }';
  await assert.rejects(sdk.sparql({ query }), /"\(\?=A\)" is not supported/);
});
