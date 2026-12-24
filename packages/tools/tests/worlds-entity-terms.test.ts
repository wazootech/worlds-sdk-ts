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

const ID = "urn:entity:1";
const OLD = "https://wazoo.dev/identity#";
const NEW = "https://schema.wazoo.dev/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const ALT_LABEL = "http://www.w3.org/2004/02/skos/core#altLabel";
const PAIRS = `[["mel","urn:person:s2/mel"],["melanie","urn:person:s1/melanie"]]`;

const melanie: StoredEntity = {
  id: ID,
  name: "Melanie",
  classIri: "http://schema.org/Person",
  embedding: [0.5, -1],
  aliases: new Map([
    ["mel", "urn:person:s2/mel"],
    ["melanie", "urn:person:s1/melanie"],
  ]),
  sessions: new Set(["s1", "s2"]),
  metadata: { source: "chat" },
};

type Row = [predicate: string, value: string];

/** What every released version has written for `melanie`. */
const oldRows: Row[] = [
  [RDF_TYPE, `${OLD}CanonicalEntity`],
  [RDF_TYPE, "http://schema.org/Person"],
  ["http://schema.org/name", "Melanie"],
  [ALT_LABEL, "mel"],
  [ALT_LABEL, "melanie"],
  [`${OLD}aliasUrn`, "urn:person:s1/melanie"],
  [`${OLD}aliasUrn`, "urn:person:s2/mel"],
  [`${OLD}aliasUrnsJson`, PAIRS],
  [`${OLD}observedIn`, "s1"],
  [`${OLD}observedIn`, "s2"],
  [`${OLD}embeddingJson`, "[0.5,-1]"],
  [`${OLD}metadataJson`, `{"source":"chat"}`],
];

/** The same facts in the terms of https://schema.wazoo.dev/. */
const newRows: Row[] = [
  [RDF_TYPE, `${NEW}CanonicalEntity`],
  [RDF_TYPE, "https://schema.org/Person"],
  ["https://schema.org/name", "Melanie"],
  [ALT_LABEL, "mel"],
  [ALT_LABEL, "melanie"],
  ["https://schema.org/identifier", "urn:person:s1/melanie"],
  ["https://schema.org/identifier", "urn:person:s2/mel"],
  [`${NEW}aliasUrnsJson`, PAIRS],
  [`${NEW}observedIn`, "s1"],
  [`${NEW}observedIn`, "s2"],
  [`${NEW}embeddingJson`, "[0.5,-1]"],
  [`${NEW}metadata`, `{"source":"chat"}`],
];

const isUrn = ([predicate]: Row) =>
  /type$|aliasUrn$|identifier$/.test(predicate);
const turtle = (rows: Row[], id = ID) =>
  rows
    .map((row) => {
      const value = isUrn(row) ? `<${row[1]}>` : JSON.stringify(row[1]);
      return `<${id}> <${row[0]}> ${value} .\n`;
    })
    .join("");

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

const sorted = (rows: Row[]) => rows.map((row) => row.join(" ")).sort();

test("put writes the same facts as before", async () => {
  const { store, rows } = await world();
  await store.put(melanie);
  assert.deepEqual(sorted(rows()), sorted(oldRows));
});

const half = (rows: Row[], rest: number) =>
  rows.filter((_, index) => index % 2 === rest);
const forms: Record<string, Row[]> = {
  "old terms": oldRows,
  "new terms": newRows,
  "both terms": [...oldRows, ...newRows],
  "some facts in each": [...half(oldRows, 0), ...half(newRows, 1)],
};

for (const [form, stored] of Object.entries(forms)) {
  const classIri = stored.some(([, value]) => value === melanie.classIri)
    ? melanie.classIri
    : "https://schema.org/Person";
  const expected = { ...melanie, classIri };

  test(`${form}: get and list return the entity once`, async () => {
    const { store } = await world(turtle(stored));
    assert.deepEqual(await store.get(ID), expected);
    assert.deepEqual(await store.list(), [expected]);
  });

  test(`${form}: putting the same entity sends nothing`, async () => {
    const { store, writes } = await world(turtle(stored));
    await store.put((await store.get(ID))!);
    assert.deepEqual(writes, []);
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
      const isType = value.endsWith("CanonicalEntity");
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
    assert.deepEqual(await store.list(), [{ ...expected, id: "urn:entity:2" }]);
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

test("if the terms disagree, the one that put writes wins, and put removes the other", async () => {
  const { store, writes, rows } = await world(
    turtle([
      [RDF_TYPE, `${NEW}CanonicalEntity`],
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
    ]),
  );
  const winner = {
    id: ID,
    name: "Melanie",
    classIri: undefined,
    embedding: [2],
    aliases: new Map([["mel", "urn:b"]]),
    sessions: new Set(["s1", "s2"]),
    metadata: { b: 2 },
  };
  assert.deepEqual(await store.get(ID), winner);
  await store.put(winner);
  assert.deepEqual(writes, ["delete"]);
  assert.deepEqual(await store.get(ID), winner);
  const values = rows().map(([, value]) => value);
  for (const lost of ["Anna", `[["mel","urn:a"]]`, "urn:a", "[1]", `{"a":1}`]) {
    assert.ok(!values.includes(lost), lost);
  }
});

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
