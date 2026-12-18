// A destroyed IndexeddbStore removeMatches stream deletes nothing more.
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine";
import { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";

const { namedNode, literal, quad } = DataFactory;
const PREDICATE = namedNode("urn:p");

test("removeMatches destroyed while awaiting the cursor deletes no more", async () => {
  const store = new IndexeddbStore({ dbName: `test-${crypto.randomUUID()}` });
  for (const index of [1, 2, 3, 4, 5]) {
    store.addQuad(quad(namedNode(`urn:s${index}`), PREDICATE, literal("x")));
  }
  await store.flush();

  let seen = 0;
  await new Promise<void>((resolve) => {
    const stream = store.removeMatches(null, PREDICATE);
    stream.on("data", () => {
      seen++;
      // Destroy after the listener returns, while the cursor advances.
      queueMicrotask(() => {
        stream.destroy();
        resolve();
      });
    });
  });
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.deepStrictEqual(seen, 1);
  assert.deepStrictEqual(await store.countQuads(null, PREDICATE), 4);
});
