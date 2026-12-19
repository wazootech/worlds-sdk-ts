import { test } from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createPostgresWorldsSdk } from "@/postgres/sdk/create-postgres-sdk.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

const { namedNode, literal, quad } = DataFactory;
const fact = (value: string) =>
  quad(namedNode(`urn:t:${value}`), namedNode("urn:t:p"), literal(value));

const importOf = (...values: string[]) => ({
  source: { kind: "quads" as const, quads: values.map(fact) },
});

test("a commit that runs again keeps the search rows of unchanged facts", async () => {
  const inner = await createPGliteSql();
  let sneak: (() => Promise<unknown>) | undefined;
  const sql: PostgresSql = {
    unsafe: async <T>(query: string, params?: unknown[]) => {
      const rows = await inner.unsafe<T>(query, params);
      // Only the import's lookup of stored facts joins a recordset.
      if (query.includes("JOIN json_to_recordset")) {
        const write = sneak;
        sneak = undefined;
        await write?.();
      }
      return rows;
    },
    begin: (fn) => inner.begin(fn),
    end: () => inner.end(),
  };
  const options = {
    provenance: { enabled: true },
    embeddingService: new FakeEmbeddingService(),
    vectorDimensions: 32,
  };
  try {
    const other = await createPostgresWorldsSdk({ ...options, sql: inner });
    await other.import(importOf("pelican", "heron"));
    const sdk = await createPostgresWorldsSdk({
      ...options,
      sql,
      searchIndexOnImport: "disabled",
    });
    // Between the import's lookup and its transaction, another process removes one fact.
    sneak = () => other.sparql({ query: 'DELETE WHERE { ?s ?p "pelican" }' });
    await sdk.import(importOf("pelican", "heron", "egret"));
    assert.strictEqual(sneak, undefined, "the other process never wrote");
    const rows = await inner.unsafe<{ text: string }>(
      "SELECT text FROM worlds_search_chunks",
    );
    assert.deepStrictEqual(
      rows.map((row) => row.text),
      ["heron"],
    );
    const stored = await inner.unsafe("SELECT 1 FROM worlds_quads");
    assert.strictEqual(stored.length, 3);
  } finally {
    await inner.end();
  }
});
