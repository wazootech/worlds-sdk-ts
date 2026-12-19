// PostgresRdfjsStore: RDF-star writes and failed writes through addQuad, and
// match paging with a filter.
import type * as rdfjs from "@rdfjs/types";
import test from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";

const { namedNode, literal, quad } = DataFactory;

/** starQuad has a triple term as its subject, which the q2 ID scheme cannot address. */
const starQuad = quad(
  quad(namedNode("urn:t:s"), namedNode("urn:t:p"), literal("o")) as never,
  namedNode("urn:t:said"),
  literal("by me"),
);

for (const provenance of [false, true]) {
  test(`addQuad and removeQuad write an RDF-star quad (provenance ${provenance})`, async () => {
    const sql = await createPGliteSql();
    try {
      const store = new PostgresRdfjsStore({ sql, provenance });
      await store.ensureSchema();
      store.addQuad(starQuad);
      await store.flush();
      assert.strictEqual(await store.countQuads(), 1);
      store.removeQuad(starQuad);
      await store.flush();
      assert.strictEqual(await store.countQuads(), 0);
    } finally {
      await sql.end();
    }
  });
}

test("a filtered match reads every page", async () => {
  const sql = await createPGliteSql();
  try {
    const store = new PostgresRdfjsStore({ sql, matchPageSize: 2 });
    await store.ensureSchema();
    const quads = ["a", "b", "c", "d", "e"].map((name) =>
      quad(namedNode("urn:t:s"), namedNode("urn:t:p"), literal(name)),
    );
    await store.applyPatch({ insertions: quads, deletions: [] });
    const read: rdfjs.Quad[] = [];
    for await (const found of store.matchPages(namedNode("urn:t:s"))) {
      read.push(found);
    }
    assert.strictEqual(read.length, 5);
  } finally {
    await sql.end();
  }
});

test("a failed addQuad is reported by flush, not as an unhandled rejection", async () => {
  const sql = await createPGliteSql();
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", listener);
  try {
    // No ensureSchema: the quads table is missing, so both writes fail.
    const store = new PostgresRdfjsStore({ sql });
    const fact = quad(namedNode("urn:t:s"), namedNode("urn:t:p"), literal("o"));
    for (const failing of [fact, starQuad]) {
      store.addQuad(failing);
      await assert.rejects(store.flush(), /does not exist/);
      // Reported once; the queue still works.
      await store.flush();
    }
    await store.ensureSchema();
    store.addQuad(fact);
    await store.flush();
    assert.strictEqual(await store.countQuads(), 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepStrictEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", listener);
    await sql.end();
  }
});
