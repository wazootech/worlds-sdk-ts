import assert from "node:assert/strict";
import test from "node:test";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import type { SparqlRequest } from "@wazootech/worlds-sdk/sparql-engine";
import { type StoredEntity, WorldsEntityStore } from "../src/mod.ts";

const ID = "urn:entity:1";
const PREFIXES = `
  PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
  PREFIX schema: <http://schema.org/>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  PREFIX identity: <https://wazoo.dev/identity#>
`;

function entity(fields: Partial<StoredEntity> = {}): StoredEntity {
  return {
    id: ID,
    name: "Melanie",
    classIri: undefined,
    embedding: undefined,
    aliases: new Map(),
    sessions: new Set(),
    metadata: undefined,
    ...fields,
  };
}

const full = entity({
  classIri: "http://schema.org/Person",
  embedding: [0.25, -1, 1e-7],
  aliases: new Map([
    ["melanie", "urn:person:s1/melanie"],
    ["mel", "urn:person:s2/mel"],
    ["m.", ""],
  ]),
  sessions: new Set(["s1", "s2"]),
  metadata: { source: "chat", nested: { turns: [1, 2] } },
});

/** A real client that also counts requests and remembers the queries. */
function setup() {
  const sdk = createMemoryWorldsSdk();
  const queries: string[] = [];
  const calls = { imports: 0 };
  const sparql = sdk.sparql.bind(sdk);
  const importRdf = sdk.import.bind(sdk);
  sdk.sparql = (request: SparqlRequest) => {
    queries.push(request.query);
    return sparql(request);
  };
  sdk.import = (request) => {
    calls.imports++;
    return importRdf(request);
  };
  const add = (turtle: string) =>
    importRdf({
      source: {
        kind: "serialized",
        data: PREFIXES + turtle,
        contentType: "text/turtle",
      },
    });
  const ask = async (pattern: string) => {
    const response = await sparql({ query: `${PREFIXES} ASK { ${pattern} }` });
    return response.kind === "ask" && response.data.boolean;
  };
  const store = new WorldsEntityStore(sdk);
  return { store, sdk, queries, calls, add, ask };
}

test("an empty world has no entities", async () => {
  const { store } = setup();
  assert.equal(await store.get(ID), undefined);
  assert.deepEqual(await store.list(), []);
});

test("get and list return what put stored", async () => {
  const { store } = setup();
  const other = entity({ id: "urn:entity:2", name: "Harborview" });
  await store.put(full);
  await store.put(other);
  assert.deepEqual(await store.get(ID), full);
  assert.deepEqual(await store.get(other.id), other);
  assert.deepEqual(await store.list(), [full, other]);
});

test("put writes facts that other queries can use", async () => {
  const { store, ask } = setup();
  await store.put(full);
  assert.ok(
    await ask(`<${ID}> a identity:CanonicalEntity, schema:Person ;
      schema:name "Melanie" ; skos:altLabel "mel", "melanie", "m." ;
      identity:aliasUrn <urn:person:s1/melanie>, <urn:person:s2/mel> ;
      identity:observedIn "s1", "s2"`),
  );
});

test("put replaces every field, also with nothing", async () => {
  const { store, ask } = setup();
  const changed = entity({
    name: "Mel",
    classIri: "http://schema.org/Organization",
    embedding: [9],
    aliases: new Map([["melanie", "urn:person:s3/melanie"]]),
    sessions: new Set(["s2", "s3"]),
    metadata: { source: "mail" },
  });
  await store.put(full);
  await store.put(changed);
  assert.deepEqual(await store.get(ID), changed);
  await store.put(entity());
  assert.deepEqual(await store.get(ID), entity());
  assert.deepEqual(await store.list(), [entity()]);
  const rest = "FILTER(?p NOT IN (schema:name, rdf:type))";
  assert.equal(await ask(`<${ID}> ?p ?o ${rest}`), false);
});

test("a put whose removal failed loses nothing and can be repeated", async () => {
  const { store, sdk } = setup();
  await store.put(full);
  const sparql = sdk.sparql;
  sdk.sparql = (request) => {
    if (!request.query.startsWith("DELETE")) return sparql(request);
    return Promise.reject(new Error("offline"));
  };
  const changed = { ...full, name: "Zoe", sessions: new Set(["s3"]) };
  await assert.rejects(store.put(changed), { message: "offline" });
  const between = (await store.get(ID))!;
  assert.deepEqual(between.sessions, new Set(["s1", "s2", "s3"]));
  sdk.sparql = sparql;
  await store.put(changed);
  assert.deepEqual(await store.get(ID), changed);
});

test("a result that isn't from a SELECT is an error, not an empty world", async () => {
  const { store, sdk } = setup();
  sdk.sparql = () => Promise.resolve({ kind: "void" });
  const message = 'Expected SELECT results, but got "void"';
  await assert.rejects(store.list(), { message });
});

test("put leaves other facts and other entities alone", async () => {
  const { store, add, ask } = setup();
  const other = { ...full, id: "urn:entity:2" };
  await store.put(full);
  await store.put(other);
  await add(`<${ID}> schema:email "mel@example.com" ; schema:alternateName
    "Melanie" . <urn:note> schema:name "Melanie" .`);
  await store.put(entity({ name: "Mel" }));
  assert.deepEqual(await store.get(other.id), other);
  assert.ok(
    await ask(`<${ID}> schema:email "mel@example.com" ; schema:alternateName
      "Melanie" . <urn:note> schema:name "Melanie"`),
  );
});

test("put sends only what changed", async () => {
  const { store, calls, queries } = setup();
  await store.put(full);
  assert.equal(calls.imports, 1);
  await store.put(full);
  assert.equal(calls.imports, 1);
  const sessions = new Set([...full.sessions, "s3"]);
  await store.put({ ...full, sessions });
  assert.equal(calls.imports, 2);
  assert.ok(queries.every((query) => query.startsWith("SELECT")));
  await store.put(full);
  assert.equal(calls.imports, 2);
  assert.equal(queries.filter((query) => query.startsWith("DELETE")).length, 1);
});

const texts = [
  `She said "hi" and 'bye'`,
  "'''\"\"\"",
  "C:\\Users\\new\\",
  'a\\\\b\\"c',
  "\\u0022 \\U00000022 \\\\u0022 \\u005C \\u00",
  "line\nbreak\r\n\ttab",
  "Zoë Åström 渡辺 🦘 \u2028",
  "é versus e\u0301",
  'x" . <urn:evil> <urn:p> "y',
  '" } ; DROP ALL ; INSERT DATA { <urn:evil> <urn:p> "',
  "<b>{?name}</b> # $1 $& %s @en ^^",
  "Melanie@en",
];

for (const text of texts) {
  test(`stores, reads, changes and removes ${JSON.stringify(text)}`, async () => {
    const { store, ask } = setup();
    const odd = entity({
      name: text,
      aliases: new Map([
        [text, "urn:person:s1/a"],
        [`${text}2`, ""],
      ]),
      sessions: new Set([text]),
      metadata: { [text]: text },
    });
    const bystander = entity({ id: "urn:entity:2", name: text });
    await store.put(bystander);
    await store.put(odd);
    assert.deepEqual(await store.get(ID), odd);
    await store.put(full);
    assert.deepEqual(await store.get(ID), full);
    await store.put(odd);
    assert.deepEqual(await store.list(), [odd, bystander]);
    assert.equal(await ask("<urn:evil> ?p ?o"), false);
  });
}

test("IDs, classes and URNs may hold any character that an IRI may", async () => {
  const { store, ask } = setup();
  const iri = "https://example.org/o'brien(1)/渡辺;a=1?b=%20&c=$1,*!#@x[0]~";
  const odd = entity({
    id: iri,
    classIri: `${iri}/class`,
    aliases: new Map([["mel", `${iri}/urn`]]),
  });
  await store.put(odd);
  await store.recordLink(iri, `${iri}/urn`, "urn:same");
  assert.deepEqual(await store.get(iri), odd);
  assert.deepEqual(await store.list(), [odd]);
  assert.ok(await ask(`<${iri}/urn> <urn:same> <${iri}>`));
  await store.put(entity({ id: iri }));
  assert.deepEqual(await store.get(iri), entity({ id: iri }));
});

for (const iri of [
  "",
  "melanie",
  "1a:b",
  "-urn:x",
  "urn:a b",
  "urn:a\u0000b",
  "urn:a\nb",
  "urn:a\\u003E",
  ...[...'<>"{}|^`\\'].map((character) => `urn:a${character}b`),
  "urn:x> ?p ?o } ; DROP ALL #",
]) {
  test(`refuses ${JSON.stringify(iri)} as an IRI and sends nothing`, async () => {
    const { store, calls, queries } = setup();
    const refused = { message: `Invalid RDF IRI: ${iri}` };
    await assert.rejects(store.get(iri), refused);
    await assert.rejects(store.put(entity({ id: iri })), refused);
    await assert.rejects(store.recordLink(iri, "urn:a", "urn:p"), refused);
    await assert.rejects(store.recordLink(ID, iri, "urn:p"), refused);
    await assert.rejects(store.recordLink(ID, "urn:a", iri), refused);
    assert.deepEqual(queries, []);
    if (iri) {
      const aliases = new Map([["mel", iri]]);
      await assert.rejects(store.put(entity({ classIri: iri })), refused);
      await assert.rejects(store.put(entity({ aliases })), refused);
    }
    assert.equal(calls.imports, 0);
    assert.deepEqual(await store.list(), []);
  });
}
