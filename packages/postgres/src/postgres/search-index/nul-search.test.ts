/**
 * Search over a literal holding U+0000 (worlds-postgres#74): the keyword scan
 * matches the decoded value exactly, and chunk rows and full-text queries,
 * which can't hold U+0000, take U+FFFD instead of failing.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createPostgresWorldsSdk } from "@/postgres/sdk/mod.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import { CONFORMANCE_VECTOR_DIMENSIONS } from "@/postgres/testing/postgres-commit-subject.ts";

const { namedNode, literal, quad } = DataFactory;
const nulQuad = (value: string) =>
  quad(namedNode("urn:x:a"), namedNode("urn:x:p"), literal(value));

/** withSdk runs a test against a fresh SDK over in-memory PGlite. */
async function withSdk(
  run: (sdk: WorldsSdkInterface) => Promise<void>,
  embeddings = false,
): Promise<void> {
  const sql = await createPGliteSql();
  try {
    const sdk = await createPostgresWorldsSdk({
      sql,
      ...(embeddings
        ? {
            embeddingService: new FakeEmbeddingService(),
            vectorDimensions: CONFORMANCE_VECTOR_DIMENSIONS,
          }
        : {}),
    });
    await run(sdk);
  } finally {
    await sql.end();
  }
}

test("keyword search finds a literal with U+0000 by its exact substrings", async () => {
  await withSdk(async (sdk) => {
    await sdk.import({
      source: { kind: "quads", quads: [nulQuad("Pelican\u0000Bay")] },
    });
    const texts = async (query: string) =>
      ((await sdk.search({ query })).results ?? []).map((hit) => hit.text);
    assert.deepStrictEqual(await texts("pelican"), ["Pelican\u0000Bay"]);
    assert.deepStrictEqual(await texts("n\u0000b"), ["Pelican\u0000Bay"]);
    assert.deepStrictEqual(await texts("pelicanbay"), []);
    assert.deepStrictEqual(await texts("x\u0000"), []);
  });
});

test("commit-time chunk projection and hybrid search accept U+0000", async () => {
  await withSdk(async (sdk) => {
    await sdk.import({
      source: { kind: "quads", quads: [nulQuad("pelican\u0000migration")] },
    });
    const { results } = await sdk.search({ query: "pelican\u0000" });
    assert.deepStrictEqual(
      results?.map((hit) => hit.subject),
      ["urn:x:a"],
    );
  }, true);
});
