import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import {
  createTestD1Store,
  literal,
  namedNode,
} from "./d1-rdfjs-store-test-helpers.ts";

const s = namedNode("urn:s");
const p = namedNode("urn:p");
const ltr = DataFactory.quad(
  s,
  p,
  literal("x", { language: "en", direction: "ltr" }),
);
const rtl = DataFactory.quad(
  s,
  p,
  literal("x", { language: "en", direction: "rtl" }),
);
const plain = DataFactory.quad(s, p, literal("x", "en"));

/** objects lists the stored objects as N-Triples-like text, sorted. */
async function objects(
  store: Awaited<ReturnType<typeof createTestD1Store>>["store"],
): Promise<string[]> {
  const quads = await collectQuadsFromStream(store.match(s, p, null, null));
  return quads
    .map((quad) => {
      const object = quad.object as rdfjs.Literal;
      return `${object.value}@${object.language}--${object.direction ?? ""}`;
    })
    .sort();
}

test("a transaction keeps two literals that differ only in direction", async () => {
  const { store, dispose } = await createTestD1Store();
  try {
    const tx = store.createTransaction();
    tx.add(ltr);
    tx.add(rtl);
    tx.add(plain);
    await tx.commit();
    assert.deepStrictEqual(await store.countQuads(), 3);
    assert.deepStrictEqual(await objects(store), [
      "x@en--",
      "x@en--ltr",
      "x@en--rtl",
    ]);
  } finally {
    await dispose();
  }
});

test("a transaction's delete is not dropped by an add with another direction", async () => {
  const { store, dispose } = await createTestD1Store();
  try {
    const seed = store.createTransaction();
    seed.add(ltr);
    await seed.commit();
    const tx = store.createTransaction();
    tx.delete(ltr);
    tx.add(rtl);
    await tx.commit();
    assert.deepStrictEqual(await objects(store), ["x@en--rtl"]);
  } finally {
    await dispose();
  }
});

test("a transaction's add is not dropped by a delete with another direction", async () => {
  const { store, dispose } = await createTestD1Store();
  try {
    const tx = store.createTransaction();
    tx.add(ltr);
    tx.delete(rtl);
    await tx.commit();
    assert.deepStrictEqual(await objects(store), ["x@en--ltr"]);
  } finally {
    await dispose();
  }
});
