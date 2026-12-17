import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { LibsqlSearchIndex } from "./libsql-search-index.ts";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import {
  createTestLibsqlConnectionDriver,
  setupLibsqlSchemaForTest,
  testLibsqlSearchQueryBuilder,
} from "@/libsql/libsql-test-fixtures.ts";

// --- Tests ---

test("LibsqlSearchIndex - Tracer Bullet: performs basic hybrid search and maps results", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  const paddedVec = Array.from({ length: 32 }, () => 0);
  paddedVec[0] = 1.0;
  const vecStr = JSON.stringify(paddedVec);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f1",
      "urn:alice",
      "urn:name",
      "urn:graph",
      "Alice is the explorer",
      "Alice is the explorer",
      vecStr,
    ],
  });

  const otherVec = [...paddedVec];
  otherVec[1] = 1.0;
  const otherVecStr = JSON.stringify(otherVec);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f2",
      "urn:bob",
      "urn:name",
      "urn:graph",
      "Bob stays back",
      "Bob stays back",
      otherVecStr,
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new FakeEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({ query: "Alice" });

  assert.ok(response.results);
  const first = response.results[0];
  assert.ok(first, "Expected at least one result.");
  assert.deepStrictEqual(first.subject, "urn:alice");
  assert.deepStrictEqual(first.predicate, "urn:name");
  assert.deepStrictEqual(first.text, "Alice is the explorer");
  assert.deepStrictEqual(typeof first.score, "number");
});

test("LibsqlSearchIndex - Scope Inclusion: limits matches only to included subjects", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  const data = Array.from({ length: 32 }, () => 0);
  data[0] = 1.0;
  const vecStr = JSON.stringify(data);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f1",
      "urn:person:1",
      "urn:bio",
      "urn:g1",
      "Loves coding and data",
      "Loves coding and data",
      vecStr,
    ],
  });
  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f2",
      "urn:person:2",
      "urn:bio",
      "urn:g1",
      "Loves coding and gardening",
      "Loves coding and gardening",
      vecStr,
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new FakeEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const base = await searchIndex.search({ query: "coding" });
  assert.deepStrictEqual(
    base.results?.length,
    2,
    "Baseline should find both coding references",
  );

  const filtered = await searchIndex.search({
    query: "coding",
    include: {
      subjects: ["urn:person:2"],
    },
  });

  assert.deepStrictEqual(
    filtered.results?.length,
    1,
    "Should return exactly one filtered match",
  );
  assert.deepStrictEqual(filtered.results?.[0].subject, "urn:person:2");
});

test("LibsqlSearchIndex - Scope Exclusion: suppresses explicitly excluded predicates", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  const data = Array.from({ length: 32 }, () => 0);
  data[0] = 1.0;
  const vecStr = JSON.stringify(data);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f1",
      "urn:e1",
      "urn:allowed",
      "urn:g",
      "Match text",
      "Match text",
      vecStr,
    ],
  });
  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
    args: [
      "f2",
      "urn:e1",
      "urn:forbidden",
      "urn:g",
      "Match text",
      "Match text",
      vecStr,
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new FakeEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({
    query: "Match",
    exclude: {
      predicates: ["urn:forbidden"],
    },
  });

  assert.deepStrictEqual(
    response.results?.length,
    1,
    "Only non-excluded predicate should remain",
  );
  assert.deepStrictEqual(response.results?.[0].predicate, "urn:allowed");
});

test("LibsqlSearchIndex - Vectorless Mode: gracefully degrades to keyword-only search when embeddingService is omitted", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  // Insert chunk rows with NULL vectors (Vectorless mode)
  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-1",
      "urn:target",
      "urn:prop",
      "urn:g",
      "Specific search term inside target document",
      "Specific search term inside target document",
    ],
  });
  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-2",
      "urn:other",
      "urn:prop",
      "urn:g",
      "Completely unrelated keywords",
      "Completely unrelated keywords",
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    // embeddingService is omitted intentionally to trigger Keyword-only FTS
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({ query: "search term" });

  assert.ok(response.results);
  assert.deepStrictEqual(
    response.results.length,
    1,
    "Should successfully locate exactly one record using raw FTS5",
  );
  assert.deepStrictEqual(response.results[0].subject, "urn:target");
  assert.deepStrictEqual(
    response.results[0].text,
    "Specific search term inside target document",
  );
});

test("LibsqlSearchIndex - Stability: executes search safely when query contains special FTS5 syntax characters without throwing crashes", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  // Insert a document we can try to find
  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-1",
      "urn:subject",
      "urn:prop",
      "urn:g",
      'The magic phrase with "quotes"',
      'The magic phrase with "quotes"',
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  // RED EXPECTATION: Running a query containing unclosed special characters (", {, etc.)
  // will crash SQLite during parsing unless sanitized.
  const dangerousQueries = [
    'magic "phrase"', // unclosed quotes within phrase
    '"hello', // starting lone quote
    "{ unclosed", // unclosed bracket
    "foo* bar", // asterisk suffix
  ];

  for (const query of dangerousQueries) {
    // This should NOT throw an error!
    const response = await searchIndex.search({ query });

    // Assert that it gracefully completes search without raising SQL exceptions
    assert.ok(response.results, `Failed on query: ${query}`);
  }
});

/** FailingEmbeddingService always rejects embed() to exercise keyword fallback. */
class FailingEmbeddingService implements EmbeddingService {
  public embed(_texts: string[]): Promise<Array<Float32Array>> {
    return Promise.reject(new Error("embedding service unavailable"));
  }
}

/** WrongDimensionEmbeddingService returns vectors with an invalid width. */
class WrongDimensionEmbeddingService implements EmbeddingService {
  public embed(texts: string[]): Promise<Array<Float32Array>> {
    return Promise.resolve(texts.map(() => new Float32Array(8)));
  }
}

test("LibsqlSearchIndex - degrades to keyword-only search when embeddingService throws", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-fts",
      "urn:fallback",
      "urn:prop",
      "urn:g",
      "Unique fallback keyword phrase",
      "Unique fallback keyword phrase",
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new FailingEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({ query: "fallback keyword" });

  assert.deepStrictEqual(response.results?.length, 1);
  assert.deepStrictEqual(response.results?.[0].subject, "urn:fallback");
});

test("LibsqlSearchIndex - degrades when embedding dimensions do not match schema", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-dim",
      "urn:dim",
      "urn:prop",
      "urn:g",
      "Dimension mismatch keyword target",
      "Dimension mismatch keyword target",
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new WrongDimensionEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({
    query: "dimension mismatch",
  });

  assert.deepStrictEqual(response.results?.length, 1);
  assert.deepStrictEqual(response.results?.[0].subject, "urn:dim");
});

test("LibsqlSearchIndex - respects custom result limit option", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  const vecStr = JSON.stringify(Array.from({ length: 32 }, () => 0));

  for (let index = 0; index < 5; index++) {
    await client.execute({
      sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, vector32(?))`,
      args: [
        `id-${index}`,
        `urn:row:${index}`,
        "urn:prop",
        "urn:g",
        `Shared limit keyword row ${index}`,
        `Shared limit keyword row ${index}`,
        vecStr,
      ],
    });
  }

  const searchIndex = new LibsqlSearchIndex({
    connection,
    embeddingService: new FakeEmbeddingService(),
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
    limit: 2,
  });

  const response = await searchIndex.search({ query: "limit keyword" });

  assert.ok(response.results);
  assert.deepStrictEqual(
    response.results.length,
    2,
    "Custom limit should cap the number of returned rows",
  );
});

test("LibsqlSearchIndex - non-ASCII queries do not crash and match via unicode61 (parity #21)", async () => {
  const client = createClient({ url: ":memory:" });
  const connection = createTestLibsqlConnectionDriver(client);
  await setupLibsqlSchemaForTest(connection);

  await client.execute({
    sql: `INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, vector) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    args: [
      "id-ar",
      "urn:item1",
      "urn:greeting",
      "",
      "\u0645\u0631\u062d\u0628\u0627",
      "\u0645\u0631\u062d\u0628\u0627",
    ],
  });

  const searchIndex = new LibsqlSearchIndex({
    connection,
    searchQueryBuilder: testLibsqlSearchQueryBuilder,
  });

  const response = await searchIndex.search({
    query: "\u0645\u0631\u062d\u0628\u0627",
  });

  assert.ok(response.results);
  assert.deepStrictEqual(
    response.results.length,
    1,
    "Arabic query must match the Arabic chunk without crashing FTS5",
  );
  assert.deepStrictEqual(
    response.results[0].text,
    "\u0645\u0631\u062d\u0628\u0627",
  );
});
