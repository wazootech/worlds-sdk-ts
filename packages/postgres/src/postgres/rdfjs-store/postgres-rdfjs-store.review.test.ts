// PostgresRdfjsStore: RDF-star writes through addQuad, and match paging with a filter.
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
