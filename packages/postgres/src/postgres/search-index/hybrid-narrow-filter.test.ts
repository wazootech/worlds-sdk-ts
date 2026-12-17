import { test } from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import {
  type EmbeddingService,
  FakeEmbeddingService,
} from "@wazootech/worlds-sdk/search-index/embedding-service";
import { buildPostgresSchemaSql } from "@/postgres/schema/postgres-schema-builder.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import { PostgresSearchIndex } from "./postgres-search-index.ts";

const { literal, namedNode, quad } = DataFactory;

// More matching facts than the default limit of 100, so a filter that runs
// after the limit loses some of them.
const FACT_COUNT = 150;
const FIELDS = [
  ["subjects", "s"],
  ["predicates", "p"],
  ["graphs", "g"],
] as const;

const facts = Array.from({ length: FACT_COUNT }, (_, index) =>
  quad(
    namedNode(`urn:s${index}`),
    namedNode(`urn:p${index}`),
    literal(`person ${index} likes bagels`),
    namedNode(`urn:g${index}`),
  ),
);

/** allBut lists every fact's value for `prefix` except the one at `index`. */
const allBut = (prefix: string, index: number) =>
  facts
    .map((_, other) => `urn:${prefix}${other}`)
    .filter((_, other) => other !== index);

/**
 * failingQueries embeds stored facts but fails for a search query, so search
 * takes its keyword-only branch after an embedding failure.
 */
const failingQueries = (): EmbeddingService => {
  const fake = new FakeEmbeddingService();
  return {
    embed: (texts) =>
      texts.some((text) => !text.includes("person"))
        ? Promise.reject(new Error("embedding service unavailable"))
        : fake.embed(texts),
  };
};

/**
 * countFound searches once per fact with a filter that lets only that fact
 * through, and counts the searches that find it.
 */
async function countFound(
  embeddingService: EmbeddingService,
  query: string,
): Promise<Record<string, number>> {
  const sql = await createPGliteSql({
    schemaSql: buildPostgresSchemaSql({ vectorDimension: 32 }),
  });
  try {
    const store = new PostgresRdfjsStore({ sql });
    await store.ensureSchema();
    await store.applyPatch({ insertions: facts, deletions: [] });
    const index = new PostgresSearchIndex({
      sql,
      vectorDimensions: 32,
      embeddingService,
    });
    await index.reindex();
    // Make the planner use the HNSW and GIN indexes, as on a large table: an
    // approximate HNSW scan filters only after its own top results.
    await sql.unsafe("SET enable_seqscan = off");
    const counts: Record<string, number> = {};
    for (const [field, prefix] of FIELDS) {
      for (const kind of ["include", "exclude"] as const) {
        let found = 0;
        for (let i = 0; i < FACT_COUNT; i++) {
          const values =
            kind === "include" ? [`urn:${prefix}${i}`] : allBut(prefix, i);
          const filter: QuadFilter = { [kind]: { [field]: values } };
          const { results } = await index.search({ query, ...filter });
          if (results?.some((result) => result.subject === `urn:s${i}`))
            found++;
        }
        counts[`${kind} ${field}`] = found;
      }
    }
    return counts;
  } finally {
    await sql.end();
  }
}

const everyFact = Object.fromEntries(
  FIELDS.flatMap(([field]) => [
    [`include ${field}`, FACT_COUNT],
    [`exclude ${field}`, FACT_COUNT],
  ]),
);

test("hybrid search - a narrow filter finds matches outside the top results", async () => {
  assert.deepStrictEqual(
    await countFound(new FakeEmbeddingService(), "bagels"),
    everyFact,
  );
  assert.deepStrictEqual(
    await countFound(new FakeEmbeddingService(), "breakfast"),
    everyFact,
  );
});

test("hybrid search - a narrow filter finds keyword matches after an embedding failure", async () => {
  // Each search warns that it degrades to keywords; keep the output readable.
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepStrictEqual(
      await countFound(failingQueries(), "bagels"),
      everyFact,
    );
  } finally {
    console.warn = warn;
  }
});
