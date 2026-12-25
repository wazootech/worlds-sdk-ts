import assert from "node:assert/strict";
import test from "node:test";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
import {
  EntityResolver,
  type StoredEntity,
  WorldsEntityStore,
} from "../src/mod.ts";
import {
  ALT_LABEL,
  forms,
  ID,
  melanie,
  NEW,
  newRows,
  OLD,
  oldRows,
  RDF_TYPE,
  type Row,
  sorted,
  turtle,
} from "./entity-fixtures.ts";

/** A client over a world with these facts, which counts what it sends. */
async function world(data = "") {
  const quads = new MemoryStore();
  const sdk = new WorldsSdk({
    quadStore: new RdfjsQuadStore({ store: quads }),
    searchIndex: new RdfjsSearchIndex(quads),
    sparqlEngine: new WazooSparqlEngine({ store: quads }),
  });
  const add = (text: string) =>
    sdk.import({
      source: { kind: "serialized", data: text, contentType: "text/turtle" },
    });
  if (data) await add(data);
  const writes: string[] = [];
  const { sparql, import: importRdf } = sdk;
  sdk.sparql = (request) => {
    if (request.query.startsWith("DELETE")) writes.push("delete");
    return sparql.call(sdk, request);
  };
  sdk.import = (request) => {
    writes.push("import");
    return importRdf.call(sdk, request);
  };
  const rows = (id = ID) =>
    quads
      .getQuads(null, null, null, null)
      .filter((quad) => quad.subject.value === id)
      .map((quad): Row => [quad.predicate.value, quad.object.value]);
  return { store: new WorldsEntityStore(sdk), sdk, quads, add, writes, rows };
}

test("put writes only the new terms, also for a class with http", async () => {
  const { store, rows } = await world();
  await store.put({ ...melanie, classIri: "http://schema.org/Person" });
  assert.deepEqual(sorted(rows()), sorted(newRows));
  assert.deepEqual(await store.get(ID), melanie);
});

for (const [form, stored] of Object.entries(forms)) {
  test(`${form}: get and list return the entity once`, async () => {
    const { store } = await world(turtle(stored));
    assert.deepEqual(await store.get(ID), melanie);
    assert.deepEqual(await store.list(), [melanie]);
  });

  test(`${form}: putting the same entity leaves only the new terms`, async () => {
    const { store, writes, rows } = await world(turtle(stored));
    await store.put((await store.get(ID))!);
    assert.deepEqual(sorted(rows()), sorted(newRows));
    const expected = {
      "old terms": ["import", "delete"],
      "new terms": [],
      "both terms": ["delete"],
      "some facts in each": ["import", "delete"],
    }[form];
    assert.deepEqual(writes, expected);
    await store.put(melanie);
    assert.deepEqual(writes, expected);
  });

  test(`${form}: a change to one field leaves only the new terms`, async () => {
    const { store, rows } = await world(turtle(stored));
    await store.put({ ...melanie, name: "Mel" });
    const changed = newRows.map(([predicate, value]): Row => {
      return [predicate, value === "Melanie" ? "Mel" : value];
    });
    assert.deepEqual(sorted(rows()), sorted(changed));
  });

  test(`${form}: put leaves no old value in any term`, async () => {
    const { store, rows } = await world(turtle(stored));
    const changed: StoredEntity = {
      id: ID,
      name: "Zoe",
      classIri: "https://schema.org/Organization",
      embedding: [9],
      aliases: new Map([["zoe", "urn:person:s3/zoe"]]),
      sessions: new Set(["s3"]),
      metadata: { source: "mail" },
    };
    await store.put(changed);
    assert.deepEqual(await store.get(ID), changed);
    const values = rows().map(([, value]) => value);
    for (const [, value] of stored) {
      const isType = value === `${NEW}CanonicalEntity`;
      assert.equal(values.includes(value), isType, value);
    }
    const bare = {
      ...changed,
      aliases: new Map(),
      sessions: new Set<string>(),
    };
    await store.put(bare);
    assert.deepEqual(await store.get(ID), bare);
    assert.ok(!rows().some(([, value]) => value.includes("s3")));
  });

  test(`${form}: delete removes the entity`, async () => {
    const other = turtle(stored, "urn:entity:2");
    const { store, rows } = await world(turtle(stored) + other);
    await store.delete(ID);
    assert.deepEqual(rows(), []);
    assert.deepEqual(await store.list(), [{ ...melanie, id: "urn:entity:2" }]);
  });

  for (const scheme of ["http", "https"]) {
    test(`${form}: the resolver finds a ${scheme} class`, async () => {
      const { store } = await world(turtle(stored));
      const resolver = new EntityResolver(store);
      const found = await resolver.resolve({
        name: "Melanie",
        classIri: `${scheme}://schema.org/Person`,
        scopedUrn: "urn:person:s3/melanie",
        sessionId: "s3",
      });
      assert.equal(found.id, ID);
      assert.equal(found.matched, true);
      const { aliases, sessions } = (await store.get(ID))!;
      assert.equal(aliases.get("melanie"), "urn:person:s3/melanie");
      assert.deepEqual(sessions, new Set(["s1", "s2", "s3"]));
      assert.deepEqual(await resolver.stats(), { entities: 1, aliased: 1 });
    });
  }

  test(`${form}: merge moves everything to the other entity`, async () => {
    const { store, rows } = await world(turtle(stored));
    const target = { ...melanie, id: "urn:entity:2", name: "Mel B" };
    await store.put({ ...target, aliases: new Map(), sessions: new Set() });
    await new EntityResolver(store).merge(ID, target.id);
    assert.deepEqual(rows(), [
      ["http://www.w3.org/2004/02/skos/core#exactMatch", target.id],
    ]);
    assert.deepEqual(await store.list(), [target]);
  });
}

test("a class of another kind still doesn't match", async () => {
  const { store } = await world(turtle(newRows));
  const classIri = "http://schema.org/Organization";
  const input = { name: "Melanie", classIri };
  const found = await new EntityResolver(store).resolve(input);
  assert.equal(found.matched, false);
});

const disagreeing: Row[] = [
  ["https://schema.org/name", "Anna"],
  ["http://schema.org/name", "Melanie"],
  [ALT_LABEL, "mel"],
  [`${NEW}aliasUrnsJson`, `[["mel","urn:a"]]`],
  [`${OLD}aliasUrnsJson`, `[["mel","urn:b"]]`],
  ["https://schema.org/identifier", "urn:a"],
  [`${OLD}aliasUrn`, "urn:b"],
  [`${NEW}embeddingJson`, "[1]"],
  [`${OLD}embeddingJson`, "[2]"],
  [`${NEW}metadata`, `{"a":1}`],
  [`${OLD}metadataJson`, `{"b":2}`],
  [`${NEW}observedIn`, "s1"],
  [`${OLD}observedIn`, "s2"],
];
const [anna, mel] = [
  { name: "Anna", embedding: [1], urn: "urn:a", metadata: { a: 1 } },
  { name: "Melanie", embedding: [2], urn: "urn:b", metadata: { b: 2 } },
];

// The first write in the new terms adds the new type. Without it, only the old
// terms can come from the store.
for (const [types, wins, loses] of [
  [[NEW], anna, mel],
  [[OLD, NEW], anna, mel],
  [[OLD], mel, anna],
] as const) {
  test(`if the terms disagree, ${wins.name} wins with the types ${types}`, async () => {
    const marks = types.map((base): Row => [
      RDF_TYPE,
      `${base}CanonicalEntity`,
    ]);
    const { store, rows } = await world(turtle([...marks, ...disagreeing]));
    const { urn, ...fields } = wins;
    const winner = {
      ...fields,
      id: ID,
      classIri: undefined,
      aliases: new Map([["mel", urn]]),
      sessions: new Set(["s1", "s2"]),
    };
    assert.deepEqual(await store.get(ID), winner);
    await store.put(winner);
    assert.deepEqual(await store.get(ID), winner);
    const left = sorted(rows()).join("\n");
    for (const lost of [
      loses.name,
      loses.urn,
      `[${loses.embedding}]`,
      JSON.stringify(loses.metadata),
      OLD,
      "http://schema.org/",
    ]) {
      assert.ok(!left.includes(lost), lost);
    }
  });
}

for (const scheme of ["http", "https"]) {
  const identifier = `${scheme}://schema.org/identifier`;

  test(`${identifier} values of others are left alone`, async () => {
    const foreign: Row[] = [
      [identifier, "https://orcid.org/0000-0001"],
      [identifier, "urn:person:s9/other"],
    ];
    const book = `<urn:book> <${identifier}> "isbn", <urn:person:s1/melanie> ;
      <https://schema.org/name> "Melanie" .`;
    const { store, add, rows } = await world(turtle(foreign) + book);
    // An alias that names the other ID doesn't make that ID the store's.
    const aliases = new Map([
      ...melanie.aliases,
      ['"urn:person:s9/other"]', "urn:person:s1/a"],
      ["urn:person:s9/other", ""],
    ]);
    await store.put({ ...melanie, aliases });
    await add(turtle([[identifier, "urn:person:s1/melanie"]]));
    assert.deepEqual(await store.list(), [{ ...melanie, aliases }]);
    assert.equal(await store.get("urn:book"), undefined);

    const bare = { ...melanie, aliases: new Map([["mel", ""]]) };
    await store.put(bare);
    const left = () => rows().filter(([predicate]) => predicate === identifier);
    assert.deepEqual(sorted(left()), sorted(foreign));
    assert.deepEqual(await store.get(ID), bare);

    await store.put({ ...melanie, aliases });
    await add(turtle([[identifier, "urn:person:s1/melanie"]]));
    await store.delete(ID);
    assert.deepEqual(sorted(rows()), sorted(foreign));
    assert.equal(rows("urn:book").length, 3);
  });
}

test("get reads one entity, and list doesn't read a type that others use", async () => {
  const { store, quads } = await world(turtle(oldRows));
  const reads: (string | undefined)[][] = [];
  const getQuads = quads.getQuads.bind(quads);
  quads.getQuads = (subject, predicate, object, graph) => {
    reads.push([subject?.value, predicate?.value, object?.value]);
    return getQuads(subject, predicate, object, graph);
  };
  await store.get(ID);
  assert.ok(reads.length > 0);
  assert.ok(reads.every(([subject]) => subject === ID));
  reads.length = 0;
  await store.list();
  const types = reads.filter(([, predicate]) => predicate === RDF_TYPE);
  assert.equal(types.length, 2);
  assert.ok(types.every(([, , type]) => type?.endsWith("CanonicalEntity")));
});
