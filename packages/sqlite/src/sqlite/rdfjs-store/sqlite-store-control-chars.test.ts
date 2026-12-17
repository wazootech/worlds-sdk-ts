import type * as rdfjs from "@rdfjs/types";
import { test } from "node:test";
import { assertEquals, assertNotEquals } from "@std/assert";
import { DataFactory, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
import {
  type QuadKey,
  quadKeyString,
} from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";

const s = DataFactory.namedNode("urn:s");
const p = DataFactory.namedNode("urn:p");

/** VALUES are literal values holding U+0000 and other control characters. */
const VALUES = [
  "\u0000",
  "a\u0000b",
  "\u0000\u0000",
  "a\u0000uri:urn:p\u0000default",
  ...Array.from({ length: 31 }, (_, i) => `x${String.fromCharCode(i + 1)}y`),
  "\u007f",
  "a|b",
  '"\\',
];

function quadOf(value: string): rdfjs.Quad {
  return DataFactory.quad(s, p, DataFactory.literal(value));
}

function withStore(run: (store: SqliteStore) => Promise<void> | void) {
  return async () => {
    const store = new SqliteStore({ path: ":memory:" });
    try {
      await run(store);
    } finally {
      store.close();
    }
  };
}

test(
  "SqliteStore - removeQuad deletes literals with control characters",
  withStore((store) => {
    for (const value of VALUES) store.addQuad(quadOf(value));
    assertEquals(store.size, VALUES.length);
    for (const value of VALUES) store.removeQuad(quadOf(value));
    assertEquals(store.size, 0);
  }),
);

test(
  "SqliteStore - a transaction deletes literals with control characters",
  withStore(async (store) => {
    let tx = store.createTransaction();
    for (const value of VALUES) tx.add(quadOf(value));
    await tx.commit();
    tx = store.createTransaction();
    for (const value of VALUES) tx.delete(quadOf(value));
    await tx.commit();
    assertEquals(store.size, 0);
  }),
);

test(
  "SqliteStore - a delete after an add in one transaction wins for a NUL literal",
  withStore(async (store) => {
    const tx = store.createTransaction();
    tx.add(quadOf("a\u0000b"));
    tx.delete(quadOf("a\u0000b"));
    await tx.commit();
    assertEquals(store.size, 0);
  }),
);

test(
  "SqliteStore - a replace import removes a quad with a NUL literal",
  withStore(async (store) => {
    const sdk = new WorldsSdk({
      quadStore: new RdfjsQuadStore({ store }),
      sparqlEngine: new WazooSparqlEngine({
        store,
        createTransaction: () => store.createTransaction(),
      }),
      searchIndex: new RdfjsSearchIndex(store),
    });
    await sdk.import({ source: { kind: "quads", quads: [quadOf("\u0000")] } });
    const kept = DataFactory.quad(
      DataFactory.blankNode("b3"),
      p,
      DataFactory.literal("\u0000"),
    );
    await sdk.import({
      mode: "replace",
      source: { kind: "quads", quads: [kept] },
    });
    const [only, ...rest] = store.getQuads();
    assertEquals(rest.length, 0);
    assertEquals(only.subject.termType, "BlankNode");
  }),
);

test("quadKeyString - never maps two different keys to one string", () => {
  // Joined on U+0000 these two were the same string.
  const a: QuadKey = ["s\u0000p", "o", "g", "h"];
  const b: QuadKey = ["s", "p\u0000o", "g", "h"];
  assertNotEquals(quadKeyString(a), quadKeyString(b));
  assertEquals(quadKeyString(a), quadKeyString([...a]));
});
