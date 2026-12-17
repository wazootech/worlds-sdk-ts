/**
 * U+0000 in a literal (worlds-postgres#74). PostgreSQL `text` and `jsonb` can't
 * hold it, so the store escapes such values; these tests pin that a literal
 * with U+0000 round-trips, matches, counts, and deletes like any other, that a
 * pattern naming one matches nothing instead of throwing, and that ordinary
 * text is stored unchanged.
 */
import test from "node:test";
import assert from "node:assert/strict";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import type { SparqlResponse } from "@wazootech/sparql-engine";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createPostgresWorldsSdk } from "@/postgres/sdk/mod.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";

const { namedNode, literal, quad, defaultGraph } = DataFactory;
const s = namedNode("urn:x:a");
const p = namedNode("urn:x:p");
const nulQuad = (value: string): rdfjs.Quad => quad(s, p, literal(value));

/** Fixture is a fresh store and SDK over one in-memory PGlite. */
interface Fixture {
  sql: PostgresSql;
  store: PostgresRdfjsStore;
  sdk: WorldsSdkInterface;
}

async function withFixture(
  run: (fixture: Fixture) => Promise<void>,
): Promise<void> {
  const sql = await createPGliteSql();
  try {
    const store = new PostgresRdfjsStore({ sql });
    const sdk = await createPostgresWorldsSdk({ sql });
    await run({ sql, store, sdk });
  } finally {
    await sql.end();
  }
}

function objectValues(response: SparqlResponse): string[] {
  assert.equal(response.kind, "select");
  if (response.kind !== "select") return [];
  return response.data.results.bindings.map((b) => {
    const value = b["o"]?.value;
    return typeof value === "string" ? value : "";
  });
}

const selectObjects = async (sdk: WorldsSdkInterface): Promise<string[]> =>
  objectValues(
    await sdk.sparql({ query: "SELECT ?o WHERE { ?s ?p ?o } ORDER BY ?o" }),
  ).sort();

test("an N-Quads import with U+0000 stores the literal and reads it back", async () => {
  await withFixture(async ({ store, sdk }) => {
    await sdk.import({
      source: {
        kind: "serialized",
        contentType: "application/n-quads",
        data: '<http://example.org/a#frag> <http://example.org/A> "\\u0000" .\n',
      },
    });
    const quads = await store.getQuads();
    assert.equal(quads.length, 1);
    assert.equal(quads[0]!.object.value, "\u0000");
    assert.deepStrictEqual(await selectObjects(sdk), ["\u0000"]);
  });
});

test("a literal with U+0000 matches, counts, and deletes like any other", async () => {
  await withFixture(async ({ store }) => {
    await store.applyPatch({
      insertions: [nulQuad("a\u0000b"), nulQuad("a%00b"), nulQuad("ab")],
      deletions: [],
    });
    const matched = await store.getQuads(null, null, literal("a\u0000b"));
    assert.deepStrictEqual(
      matched.map((q) => q.object.value),
      ["a\u0000b"],
    );
    assert.equal(await store.countQuads(null, null, literal("a\u0000b")), 1);
    assert.equal(await store.countQuads(null, null, literal("a%00b")), 1);
    await store.applyPatch({
      insertions: [],
      deletions: [nulQuad("a\u0000b")],
    });
    assert.deepStrictEqual(
      (await store.getQuads()).map((q) => q.object.value).sort(),
      ["a%00b", "ab"],
    );
  });
});

test("values with U+0000 and percent signs stay distinct and exact", async () => {
  await withFixture(async ({ store }) => {
    const values = ["%00\u0000", "\u0000\u0000", "%25\u0000", "%\u0000"];
    await store.applyPatch({
      insertions: values.map(nulQuad),
      deletions: [],
    });
    assert.deepStrictEqual(
      (await store.getQuads()).map((q) => q.object.value).sort(),
      [...values].sort(),
    );
    for (const value of values) {
      assert.equal(await store.countQuads(null, null, literal(value)), 1);
    }
  });
});

test("addQuad and removeQuad handle a literal with U+0000", async () => {
  await withFixture(async ({ store }) => {
    store.addQuad(quad(s, p, literal("x\u0000", "en"), defaultGraph()));
    await store.flush();
    assert.equal(await store.countQuads(), 1);
    store.removeQuad(quad(s, p, literal("x\u0000", "en"), defaultGraph()));
    await store.flush();
    assert.equal(await store.countQuads(), 0);
  });
});

test("a pattern naming a literal with U+0000 matches nothing instead of throwing", async () => {
  await withFixture(async ({ sdk }) => {
    await sdk.sparql({ query: 'INSERT DATA { <urn:x:a> <urn:x:p> "ok" }' });
    const bad = '"bad\\u0000x"';
    assert.deepStrictEqual(
      objectValues(
        await sdk.sparql({ query: `SELECT ?o WHERE { ?s ?p ${bad} }` }),
      ),
      [],
    );
    await sdk.sparql({
      query: `DELETE WHERE { <urn:x:a> <urn:x:p> ${bad} . }`,
    });
    await sdk.sparql({ query: `DELETE DATA { <urn:x:a> <urn:x:p> ${bad} . }` });
    await sdk.sparql({
      query: 'INSERT { ?s ?p "copy\\u0000" } WHERE { ?s ?p "ok" }',
    });
    assert.deepStrictEqual(await selectObjects(sdk), ["copy\u0000", "ok"]);
  });
});

test("ordinary text is stored unchanged in the key columns and the payload", async () => {
  await withFixture(async ({ sql, store }) => {
    await store.applyPatch({ insertions: [nulQuad("a%00b")], deletions: [] });
    const rows = await sql.unsafe<{ okey: string; v: string }>(
      "SELECT okey, payload->'o'->>'v' AS v FROM worlds_quads",
    );
    assert.deepStrictEqual(rows, [
      {
        okey: "literal:a%00b|||http://www.w3.org/2001/XMLSchema#string",
        v: "a%00b",
      },
    ]);
  });
});
