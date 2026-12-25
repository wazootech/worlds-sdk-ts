import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import {
  createResolveEntityTool,
  EntityResolver,
  WorldsEntityStore,
} from "../src/mod.ts";

const ID = "urn:entity:1";
const HEADER = `
  PREFIX schema: <http://schema.org/>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  PREFIX identity: <https://wazoo.dev/identity#>
  <${ID}> a identity:CanonicalEntity`;

/** A world that already holds the entity ID with the given facts. */
async function worldWith(facts: string) {
  const sdk = createMemoryWorldsSdk();
  const data = `${HEADER} ${facts} .`;
  await sdk.import({
    source: { kind: "serialized", data, contentType: "text/turtle" },
  });
  const ask = async (pattern: string) => {
    const query = `${HEADER.replace(/<urn[^]*/, "")} ASK { <${ID}> ${pattern} }`;
    const response = await sdk.sparql({ query });
    return response.kind === "ask" && response.data.boolean;
  };
  return { store: new WorldsEntityStore(sdk), sdk, ask };
}

test("the resolveEntity tool works with a Worlds client", async () => {
  const sdk = createMemoryWorldsSdk();
  // Each call gets a new store and resolver, so all state is in the world.
  const run = async (input: object) => {
    const resolver = new EntityResolver(new WorldsEntityStore(sdk));
    const { execute } = createResolveEntityTool(resolver);
    const options = { toolCallId: "1", messages: [], context: {} };
    return (await execute!({ operation: "stats", ...input }, options)) as {
      success: boolean;
      data?: Record<string, unknown>;
    };
  };
  const name = `Melanie "Mel" O'Brien \\ 渡辺`;
  const alias = name.toLowerCase();
  const resolve = { operation: "resolve", name };
  const first = await run({
    ...resolve,
    classIri: "http://schema.org/Person",
    scopedUrn: "urn:person:s1/melanie",
    sessionId: "s1",
  });
  const id = first.data?.id as string;
  assert.deepEqual(first, {
    success: true,
    data: { id, name, classIri: "http://schema.org/Person", matched: false },
  });

  const again = await run({
    ...resolve,
    scopedUrn: "urn:person:s2/melanie",
    sessionId: "s2",
  });
  assert.equal(again.data?.matched, true);
  assert.equal(again.data?.id, id);
  assert.deepEqual(await new WorldsEntityStore(sdk).get(id), {
    id,
    name,
    classIri: "https://schema.org/Person",
    embedding: undefined,
    aliases: new Map([[alias, "urn:person:s2/melanie"]]),
    sessions: new Set(["s1", "s2"]),
    metadata: undefined,
  });

  const org = await run({
    operation: "resolve",
    name: "Harborview",
    scopedUrn: "urn:org:s1/harborview",
  });
  assert.equal(org.data?.matched, false);
  const stats = await run({});
  assert.deepEqual(stats.data, { entities: 2, aliased: 2 });

  const orgId = org.data?.id as string;
  const merged = await run({
    operation: "merge",
    sourceId: id,
    targetId: orgId,
  });
  const data = {
    id: orgId,
    name: "Harborview",
    aliases: ["harborview", alias],
  };
  assert.deepEqual(merged, { success: true, data: { ...data, removedId: id } });
  assert.deepEqual(await run({ operation: "lookup", id: orgId }), {
    success: true,
    data,
  });
  assert.equal((await run({ operation: "lookup", id })).success, false);
  assert.deepEqual((await run({})).data, { entities: 1, aliased: 1 });
  // The removed ID keeps only the link that points to the entity it became.
  const exact = "<http://www.w3.org/2004/02/skos/core#exactMatch>";
  const ask = async (query: string) => {
    const response = await sdk.sparql({ query });
    return response.kind === "ask" && response.data.boolean;
  };
  const rest = `ASK { <${id}> ?p ?o FILTER(?p != ${exact}) }`;
  assert.equal(await ask(rest), false);
  const link = `ASK { <${id}> ${exact} <${orgId}> }`;
  assert.equal(await ask(link), true);
});

test("a translated name keeps its language", async () => {
  const { store, ask } = await worldWith(
    `; schema:name "Melanie"@en, "メラニー"@ja ; skos:altLabel "Mel"@en`,
  );
  const stored = (await store.get(ID))!;
  assert.equal(stored.name, "Melanie");
  assert.deepEqual([...stored.aliases.keys()], ["Mel"]);
  const resolver = new EntityResolver(store);
  const resolved = await resolver.resolve({
    name: "melanie",
    sessionId: "s1",
    scopedUrn: "urn:person:s1/melanie",
  });
  assert.equal(resolved.id, ID);
  const name = "<https://schema.org/name>";
  assert.ok(
    await ask(`${name} "Melanie"@en, "メラニー"@ja ; skos:altLabel "Mel"@en`),
  );
  assert.equal(await ask(`${name} "Melanie"`), false);
  assert.equal(await ask("schema:name ?any"), false);

  await store.put({ ...stored, name: "Zoë", aliases: new Map() });
  assert.equal((await store.get(ID))?.name, "Zoë");
  assert.equal(await ask(`skos:altLabel ?any`), false);
});

test("a name without a language comes before a translation", async () => {
  const { store } = await worldWith(
    `; schema:name "Anna"@en, "Melanie", "Zoe"@fr`,
  );
  assert.equal((await store.get(ID))?.name, "Melanie");
});

test("an entity that version 0.2.2 stored keeps the URN of its alias", async () => {
  const { store } = await worldWith(`; schema:name "Melanie" ;
    skos:altLabel "mel" ; identity:aliasUrn <urn:person:s1/mel>`);
  const { aliases } = (await store.get(ID))!;
  assert.deepEqual(aliases, new Map([["mel", "urn:person:s1/mel"]]));
});

test("what version 0.2.2 left ambiguous reads the same each time", async () => {
  const names = ["Zoe", "Anna", "Melanie"];
  for (const [first, second, third] of [names, [...names].reverse()]) {
    const { store } = await worldWith(`;
      schema:name "${first}", "${second}", "${third}" ;
      skos:altLabel "a", "b" ; identity:aliasUrn <urn:1>, <urn:2>`);
    const { name, aliases } = (await store.get(ID))!;
    assert.equal(name, "Anna");
    const unknown = new Map([
      ["a", ""],
      ["b", ""],
    ]);
    assert.deepEqual(aliases, unknown);
  }
});

test("facts that the store can't use don't break a read", async () => {
  const { store } = await worldWith(`, [] ; schema:name "Melanie" .
    <urn:entity:nameless> a identity:CanonicalEntity .
    [] a identity:CanonicalEntity ; schema:name "Blank"`);
  const [only, ...rest] = await store.list();
  assert.deepEqual(rest, []);
  assert.equal(only.name, "Melanie");
  assert.equal(only.classIri, undefined);
  assert.equal(await store.get("urn:entity:nameless"), undefined);
});

test("a broken metadata value names the entity", async () => {
  const { store } = await worldWith(
    `; schema:name "Melanie" ; identity:metadataJson "{"`,
  );
  const message = `Invalid persisted identity metadata for ${ID}`;
  await assert.rejects(store.get(ID), { message });
});

test("works within the limits of the hosted API", async () => {
  // It cuts a result off at 1,000 rows and refuses a query over 20,000 characters.
  const { store, sdk } = await worldWith(`; schema:name "Melanie"`);
  const sparql = sdk.sparql.bind(sdk);
  sdk.sparql = async (request) => {
    assert.ok(request.query.length <= 20_000, "query too long");
    const response = await sparql(request);
    if (response.kind === "select") response.data.results.bindings.splice(1000);
    return response;
  };
  const numbers = Array.from({ length: 1100 }, (_, index) => index);
  const sessions = new Set(numbers.map((number) => `s${number}`));
  const embedding = numbers.map((number) => 1 / (number + 3));
  const stored = { ...(await store.get(ID))!, sessions, embedding };
  await store.put(stored);
  await store.put({ ...stored, id: "urn:entity:2" });
  const list = await store.list();
  assert.deepEqual(list, [stored, { ...stored, id: "urn:entity:2" }]);
  await store.put({ ...stored, embedding: [1] });
  assert.deepEqual(await store.get(ID), { ...stored, embedding: [1] });
});
