import { test } from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { buildPostgresSchemaSql } from "@/postgres/schema/postgres-schema-builder.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import { PostgresSearchIndex } from "./postgres-search-index.ts";

const { literal, namedNode, quad } = DataFactory;

const fact = (subject: string, predicate: string, graph: string) =>
  quad(
    namedNode(subject),
    namedNode(predicate),
    literal(`${subject} bagels`),
    namedNode(graph),
  );

test("hybrid search excludes a fact that matches any criterion", async () => {
  const sql = await createPGliteSql({
    schemaSql: buildPostgresSchemaSql({ vectorDimension: 3 }),
  });
  try {
    const store = new PostgresRdfjsStore({ sql });
    await store.ensureSchema();
    await store.applyPatch({
      insertions: [
        fact("urn:a", "urn:p", "urn:g1"),
        fact("urn:b", "urn:p", "urn:g2"),
        fact("urn:c", "urn:q", "urn:g1"),
        fact("urn:d", "urn:p", "urn:g1"),
      ],
      deletions: [],
    });
    const index = new PostgresSearchIndex({
      sql,
      embeddingService: {
        embed: (texts) => Promise.resolve(texts.map(() => [1, 0, 0])),
      },
      vectorDimensions: 3,
    });
    await index.reindex();
    const subjects = async (exclude: SearchRequest["exclude"]) => {
      const { results } = await index.search({ query: "bagels", exclude });
      return (results ?? []).map((result) => result.subject).sort();
    };

    assert.deepStrictEqual(await subjects({ subjects: ["urn:a"] }), [
      "urn:b",
      "urn:c",
      "urn:d",
    ]);
    assert.deepStrictEqual(
      await subjects({
        subjects: ["urn:a"],
        graphs: ["urn:g2"],
        predicates: ["urn:q"],
      }),
      ["urn:d"],
    );
  } finally {
    await sql.end();
  }
});
