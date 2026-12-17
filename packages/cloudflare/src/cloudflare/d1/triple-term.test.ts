import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { rdfStarWorld } from "@wazootech/worlds-sdk/testing";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createCloudflareWorldsSdk } from "@/cloudflare/mod.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { buildInsertRow, quadFromD1Row } from "./d1-quad-row.ts";
import { buildD1QuadPatternWhereClause } from "@/cloudflare/quad-store/d1-quad-where-sql.ts";
import {
  decodeTripleTerm,
  encodeTripleTerm,
} from "@wazootech/worlds-sdk/quad-store";

const { blankNode, literal, namedNode, quad } = DataFactory;

/** withSdk runs `body` on a fresh miniflare-backed SDK and disposes it. */
async function withSdk(
  body: (sdk: WorldsSdkInterface) => Promise<void>,
): Promise<void> {
  const substrate = await createTestD1();
  try {
    await body(
      await createCloudflareWorldsSdk({ database: substrate.database }),
    );
  } finally {
    await substrate.dispose();
  }
}

/** exportNQuads returns the world as sorted N-Quads lines. */
async function exportNQuads(sdk: WorldsSdkInterface): Promise<string[]> {
  const response = await sdk.export({
    format: { kind: "serialized", contentType: "application/n-quads" },
  });
  assert.equal(response.kind, "serialized");
  return response.data.split("\n").filter(Boolean).sort();
}

/** selectValues runs a one-variable SELECT and returns the values of `name`. */
async function selectValues(
  sdk: WorldsSdkInterface,
  query: string,
  name: string,
): Promise<string[]> {
  const response = await sdk.sparql({ query });
  if (response.kind !== "select") throw new Error(response.kind);
  return response.data.results.bindings.map((row) => String(row[name]?.value));
}

test("a triple term in object position round-trips", async () => {
  await withSdk(async (sdk) => {
    await sdk.sparql({
      query:
        'INSERT DATA { <urn:bob> <urn:heard> <<( <urn:alice> <urn:likes> "tea"@en--rtl )>> . <urn:bob> <urn:saw> <<( _:x <urn:p> <<( <urn:a> <urn:b> "q\\"\\n" )>> )>> }',
    });
    const lines = await exportNQuads(sdk);
    assert.equal(lines.length, 2);
    assert.match(
      lines[0]!,
      /^<urn:bob> <urn:heard> <<\( <urn:alice> <urn:likes> "tea"@en--rtl \)>> \.$/,
    );
    assert.match(lines[1]!, /<urn:bob> <urn:saw> <<\( _:\S+ <urn:p> <<\(/);
    assert.deepEqual(
      await selectValues(
        sdk,
        "SELECT ?o WHERE { <urn:bob> <urn:heard> <<( ?s ?p ?o )>> }",
        "o",
      ),
      ["tea"],
    );
  });
});

test("the parity corpus's rdfStarWorld stores and answers its queries", async () => {
  await withSdk(async (sdk) => {
    await sdk.import({
      source: {
        kind: "serialized",
        data: rdfStarWorld.nquads,
        contentType: "application/n-quads",
      },
    });
    assert.equal((await exportNQuads(sdk)).length, rdfStarWorld.totalQuads);
    for (const sparqlCase of rdfStarWorld.sparql ?? []) {
      const response = await sdk.sparql({ query: sparqlCase.query });
      if (response.kind !== "select") throw new Error(response.kind);
      assert.deepEqual(
        response.data.results.bindings,
        sparqlCase.expected.kind === "select"
          ? sparqlCase.expected.bindings
          : [],
        sparqlCase.name,
      );
    }
  });
});

test("a bound triple term matches and deletes only itself", async () => {
  await withSdk(async (sdk) => {
    await sdk.sparql({
      query:
        "INSERT DATA { <urn:a> <urn:p> <<( <urn:s> <urn:p> <urn:o> )>> . <urn:b> <urn:p> <<( <urn:s> <urn:p> <urn:other> )>> }",
    });
    const query =
      "SELECT ?s WHERE { ?s <urn:p> <<( <urn:s> <urn:p> <urn:o> )>> }";
    assert.deepEqual(await selectValues(sdk, query, "s"), ["urn:a"]);
    await sdk.sparql({
      query: "DELETE DATA { <urn:a> <urn:p> <<( <urn:s> <urn:p> <urn:o> )>> }",
    });
    assert.deepEqual(await selectValues(sdk, query, "s"), []);
    assert.equal((await exportNQuads(sdk)).length, 1);
  });
});

test("a triple-term row stores the encoded term and matches by it", () => {
  const term = quad(namedNode("urn:s"), namedNode("urn:p"), literal("x"));
  const row = buildInsertRow(
    quad(namedNode("urn:a"), namedNode("urn:b"), term),
    "id",
  );
  assert.equal(row.o, encodeTripleTerm(term));
  assert.equal(row.o_type, "Quad");
  assert.ok(quadFromD1Row({ ...row }).object.equals(term));
  const where = buildD1QuadPatternWhereClause({
    subject: null,
    predicate: null,
    object: term,
    graph: null,
  });
  assert.deepEqual(where.args, [encodeTripleTerm(term), "Quad"]);
});

test("encodeTripleTerm and decodeTripleTerm are inverses", () => {
  const term = quad(
    blankNode("b1"),
    namedNode("urn:p"),
    quad(
      namedNode("urn:s"),
      namedNode("urn:q>"),
      literal('a\\b"c\u0000\r\né', namedNode("urn:dt")),
    ),
  );
  const text = encodeTripleTerm(term);
  assert.ok(decodeTripleTerm(text).equals(term));
  assert.equal(encodeTripleTerm(decodeTripleTerm(text)), text);
  assert.throws(() => decodeTripleTerm('["I","urn:not-a-triple"]'));
  const tagged: rdfjs.Quad = quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    literal("x", { language: "ar", direction: "rtl" }),
  );
  assert.ok(decodeTripleTerm(encodeTripleTerm(tagged)).equals(tagged));
  assert.ok(
    decodeTripleTerm(
      encodeTripleTerm(
        quad(namedNode("urn:s"), namedNode("urn:p"), literal("x", "en")),
      ),
    ).equals(quad(namedNode("urn:s"), namedNode("urn:p"), literal("x", "en"))),
  );
});

// Text the adapter's own encoder (removed for the SDK's in 0.11.9) wrote, so
// rows stored before the switch still decode and match.
const OLD_ENCODER_TEXT =
  '["T",["I","urn:s"],["I","urn:p"],["T",["I","urn:a"],["I","urn:b"],["L","a\\"é","","","urn:dt"]]]';
const OLD_ENCODER_DIRECTION_TEXT =
  '["T",["B","b1"],["I","urn:p"],["T",["I","urn:s"],["I","urn:q"],["L","tea","ar","rtl",""]]]';

test("text from the old adapter encoder decodes to the same term", () => {
  const typed = quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    quad(
      namedNode("urn:a"),
      namedNode("urn:b"),
      literal('a"é', namedNode("urn:dt")),
    ),
  );
  assert.ok(decodeTripleTerm(OLD_ENCODER_TEXT).equals(typed));
  assert.equal(encodeTripleTerm(typed), OLD_ENCODER_TEXT);
  const tagged = quad(
    blankNode("b1"),
    namedNode("urn:p"),
    quad(
      namedNode("urn:s"),
      namedNode("urn:q"),
      literal("tea", { language: "ar", direction: "rtl" }),
    ),
  );
  assert.ok(decodeTripleTerm(OLD_ENCODER_DIRECTION_TEXT).equals(tagged));
  assert.equal(encodeTripleTerm(tagged), OLD_ENCODER_DIRECTION_TEXT);
});
