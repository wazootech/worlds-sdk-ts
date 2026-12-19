/** Search against a real Postgres through postgres.js, compared with PGlite. */
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import {
  type EmbeddingService,
  FakeEmbeddingService,
} from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createPostgresWorldsSdk } from "@/postgres/sdk/mod.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { onServer } from "./open-server.ts";

const { quad, namedNode, literal, defaultGraph } = DataFactory;

const fact = (subject: string, predicate: string, graph: string, text = "") =>
  quad(
    namedNode(`urn:${subject}`),
    namedNode(`urn:${predicate}`),
    literal(text),
    graph ? namedNode(`urn:${graph}`) : defaultGraph(),
  );

const FACTS = [
  fact("a", "p", "g1", "bagels 50% off"),
  fact("b", "p", "g2", "bagels, bagels"),
  fact("c", "q", "g1", "Fresh Bagels daily"),
  fact("d", "p", "", "bagels"),
  fact("e", "p", "g1", "tea"),
  fact("é", "q", "g2", 'the "best" \\ bagels'),
];

/** FILTERS pairs each filter with the subjects it lets through. */
const FILTERS: [filter: QuadFilter, subjects: string][] = [
  [{}, "abcdeé"],
  [{ include: { subjects: ["urn:a", "urn:e", "urn:é"] } }, "aeé"],
  [{ include: { predicates: ["urn:q"] } }, "cé"],
  [{ include: { graphs: ["urn:g1"] } }, "ace"],
  [{ include: { graphs: [""] } }, "d"],
  [
    {
      include: {
        subjects: ["urn:a", "urn:b", "urn:c"],
        predicates: ["urn:p"],
        graphs: ["urn:g1"],
      },
    },
    "a",
  ],
  [{ exclude: { subjects: ["urn:a", "urn:é"] } }, "bcde"],
  [{ exclude: { predicates: ["urn:q"] } }, "abde"],
  [{ exclude: { graphs: ["urn:g1"] } }, "bdé"],
  [{ exclude: { graphs: [""] } }, "abceé"],
  [
    {
      exclude: {
        subjects: ["urn:a"],
        predicates: ["urn:q"],
        graphs: ["urn:g2"],
      },
    },
    "de",
  ],
  [
    {
      include: { graphs: ["urn:g1"] },
      exclude: { subjects: ["urn:a"] },
    },
    "ce",
  ],
];

/** rankedEmbeddings gives every fact and the query a different direction. */
const rankedEmbeddings: EmbeddingService = {
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => [
        1,
        text.length,
        ...Array.from({ length: 30 }, () => 0),
      ]),
    ),
};

type Run = (sdk: WorldsSdkInterface) => Promise<void>;

/** onBoth runs the same calls on the real server and on PGlite. */
async function onBoth(
  server: PostgresSql,
  options: {
    embeddingService?: EmbeddingService;
    searchIndexOnImport?: "disabled";
  },
  run: Run,
): Promise<void> {
  const pglite = await createPGliteSql();
  try {
    for (const sql of [pglite, server]) {
      const sdk = await createPostgresWorldsSdk({
        sql,
        vectorDimensions: 32,
        ...options,
      });
      await sdk.import({ source: { kind: "quads", quads: FACTS } });
      await run(sdk);
    }
  } finally {
    await pglite.end();
  }
}

/** found lists the subjects a search returns, sorted. */
async function found(
  sdk: WorldsSdkInterface,
  query: string,
  filter: QuadFilter = {},
): Promise<string> {
  const { results } = await sdk.search({ query, ...filter });
  const subjects = (results ?? []).map((r) => r.subject.slice("urn:".length));
  return subjects.sort().join("");
}

onServer("keyword search applies every filter", async (server) => {
  await onBoth(server.connect(), {}, async (sdk) => {
    for (const [filter, subjects] of FILTERS) {
      assert.equal(
        await found(sdk, "bagels", filter),
        subjects.replace("e", ""),
        JSON.stringify(filter),
      );
    }
    assert.equal(await found(sdk, "50%"), "a");
    assert.equal(await found(sdk, "0_%"), "");
    assert.equal(await found(sdk, '"best" \\'), "é");
  });
});

onServer("hybrid search applies every filter", async (server) => {
  const embeddingService = new FakeEmbeddingService();
  await onBoth(server.connect(), { embeddingService }, async (sdk) => {
    // Every vector is the same, so each fact the filter lets through matches.
    for (const [filter, subjects] of FILTERS) {
      assert.equal(
        await found(sdk, "bagels", filter),
        subjects,
        JSON.stringify(filter),
      );
    }
  });
});

onServer("hybrid search ranks as PGlite does", async (server) => {
  const responses: unknown[] = [];
  await onBoth(
    server.connect(),
    { embeddingService: rankedEmbeddings },
    async (sdk) => {
      const all = await sdk.search({ query: "bagels daily" });
      const top = await sdk.search({
        query: "bagels daily",
        topK: 2,
        exclude: { subjects: ["urn:c"] },
      });
      // "bagels daily" and the fact that has both words rank apart from the rest.
      assert.equal(all.results?.[0]?.subject, "urn:c");
      assert.equal(all.results?.length, FACTS.length);
      assert.equal(top.results?.length, 2);
      responses.push([all, top]);
    },
  );
  assert.deepStrictEqual(responses[1], responses[0]);
});

onServer("reindex rebuilds in scope, then everything", async (server) => {
  const options = {
    embeddingService: new FakeEmbeddingService(),
    searchIndexOnImport: "disabled",
  } as const;
  await onBoth(server.connect(), options, async (sdk) => {
    assert.equal(await found(sdk, "bagels"), "");
    assert.deepStrictEqual(
      await sdk.reindex({ include: { graphs: ["urn:g1"] }, readPageSize: 2 }),
      { processedQuadCount: 6, chunkRowCount: 3 },
    );
    assert.equal(await found(sdk, "bagels"), "ace");
    assert.deepStrictEqual(
      await sdk.reindex({ exclude: { predicates: ["urn:q"] } }),
      { processedQuadCount: 6, chunkRowCount: 4 },
    );
    assert.equal(await found(sdk, "bagels"), "abcde");
    assert.deepStrictEqual(await sdk.reindex(), {
      processedQuadCount: 6,
      chunkRowCount: 6,
    });
    assert.equal(await found(sdk, "bagels"), "abcdeé");
  });
});
