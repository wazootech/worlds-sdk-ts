import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { quadKey } from "@/indexeddb/rdfjs-store/quad-record.ts";
import { DB_VERSION } from "@/indexeddb/schema.ts";
import { toQuadRecord } from "@wazootech/worlds-sdk/quad-store";

const { namedNode, literal, quad, defaultGraph } = DataFactory;
const s = namedNode("urn:s");
const p = namedNode("urn:p");
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** legacyTermKey is the key the store wrote before it used the engine's. */
function legacyTermKey(term: rdfjs.Term): string {
  if (term.termType === "NamedNode") return `uri:${term.value}`;
  if (term.termType === "DefaultGraph") return "default";
  return `literal:${term.value}|||${XSD_STRING}`;
}

/** legacyRow is a quad row as a version 2 database holds it. */
function legacyRow(q: rdfjs.Quad) {
  const [skey, pkey, okey, gkey] = [
    q.subject,
    q.predicate,
    q.object,
    q.graph,
  ].map(legacyTermKey);
  const payload = JSON.stringify({
    s: { t: "N", v: q.subject.value },
    p: { t: "N", v: q.predicate.value },
    o: { t: "L", v: q.object.value, lang: "", dir: "", dt: XSD_STRING },
    g: { t: "D" },
  });
  return {
    key: [skey, pkey, okey, gkey].join("\u0000"),
    skey,
    pkey,
    okey,
    gkey,
    payload,
  };
}

// `c\!` moves to the key `c\\!` had, so a migration must not overwrite it.
const values = [
  "plain",
  "a|b",
  "a\\b",
  "c\\!",
  "c\\\\!",
  "a\u0000b",
  "a\u0000|b",
];
const quads = values.map((value) => quad(s, p, literal(value)));

/** openVersion2 creates a version 2 database holding `rows`. */
function openVersion2(dbName: string, rows: object[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 2);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("quads", {
        keyPath: "key",
      });
      for (const name of ["skey", "pkey", "okey", "gkey"])
        store.createIndex(name, name);
      request.result.createObjectStore("search_chunks", {
        keyPath: "id",
        autoIncrement: true,
      });
      for (const row of rows) store.put(row);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

test("IndexeddbStore re-keys a version 2 database on open", async () => {
  const dbName = `rekey-${crypto.randomUUID()}`;
  const plain = legacyRow(quads[0]!);
  await openVersion2(dbName, quads.map(legacyRow));
  const store = new IndexeddbStore({ dbName });
  const db = await store.openDb();
  assert.equal(db.version, DB_VERSION);
  const keys = await new Promise<IDBValidKey[]>((resolve) => {
    const request = db.transaction("quads").objectStore("quads").getAllKeys();
    request.onsuccess = () => resolve(request.result);
  });
  assert.deepEqual(keys.sort(), quads.map(quadKey).sort());
  // A row without reserved characters is left exactly as it was.
  const kept = await new Promise((resolve) => {
    const request = db.transaction("quads").objectStore("quads").get(plain.key);
    request.onsuccess = () => resolve(request.result);
  });
  assert.deepEqual(kept, plain);
  for (const q of quads) {
    assert.equal(
      (await store.getQuads(null, null, q.object, defaultGraph())).length,
      1,
    );
  }
  await store.applyPatch({ insertions: quads, deletions: [] });
  assert.equal(await store.countQuads(), quads.length);
  await store.applyPatch({ insertions: [], deletions: quads });
  assert.equal(await store.countQuads(), 0);
});

test("quadKey keeps quads apart when term values hold U+0000", async () => {
  // Joined by a bare NUL, these two quads had the same key.
  const a = quad(
    namedNode("urn:a\u0000uri:urn:b"),
    namedNode("urn:c"),
    literal("o"),
  );
  const b = quad(
    namedNode("urn:a"),
    namedNode("urn:b\u0000uri:urn:c"),
    literal("o"),
  );
  assert.notEqual(quadKey(a), quadKey(b));
  const store = new IndexeddbStore({ dbName: `rekey-${crypto.randomUUID()}` });
  await store.applyPatch({ insertions: [a, b], deletions: [] });
  assert.equal(await store.countQuads(), 2);
});

test("IndexeddbStore re-keys a U+0000 row whose payload escapes it", async () => {
  const dbName = `rekey-${crypto.randomUUID()}`;
  const q = quad(s, p, literal("a\u0000b"));
  const row = { ...legacyRow(q), payload: JSON.stringify(toQuadRecord(q)) };
  assert.ok(!/[|\\]/.test(row.payload));
  await openVersion2(dbName, [row]);
  const store = new IndexeddbStore({ dbName });
  assert.deepEqual(
    (await store.getQuads()).map((stored) => quadKey(stored)),
    [quadKey(q)],
  );
  await store.applyPatch({ insertions: [q], deletions: [] });
  assert.equal(await store.countQuads(), 1);
  await store.applyPatch({ insertions: [], deletions: [q] });
  assert.equal(await store.countQuads(), 0);
});
