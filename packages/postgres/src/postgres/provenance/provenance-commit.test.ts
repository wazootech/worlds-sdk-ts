/**
 * Postgres-specific provenance checks the shared suites cannot make: records
 * roll back with a failed commit, a commit that overlaps another process's
 * write runs again, the tables are made once however many processes open the
 * world, and the SDK factory wires provenance, history and erase.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { DataFactory } from "@wazootech/sparql-engine";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { PostgresQuadStore } from "@/postgres/quad-store/postgres-quad-store.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import { createPostgresWorldsSdk } from "@/postgres/sdk/create-postgres-sdk.ts";
import { queryProvenance } from "./query-provenance.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { rejected } from "@/postgres/testing/assertions.ts";
import { ProvenanceDatabase } from "@/postgres/testing/postgres-provenance-subject.ts";

const { namedNode, literal, quad } = DataFactory;
const fact = (name: string, value = `${name} text`) =>
  quad(namedNode(`urn:t:${name}`), namedNode("urn:t:p"), literal(value));

let database: ProvenanceDatabase;
before(async () => {
  database = await ProvenanceDatabase.open();
});
after(async () => {
  await database.close();
});

test("a failed commit leaves no records and no quads", async () => {
  const { subject } = await database.world();
  await subject.commit({ insertions: [fact("a")], deletions: [] });
  subject.failNextWrite!();
  await rejected(
    () => subject.commit({ insertions: [fact("b")], deletions: [fact("a")] }),
    Error,
    "injected write failure",
  );
  assert.strictEqual((await subject.records()).length, 1);
  assert.deepStrictEqual(
    (await subject.storedQuads()).map((q) => q.subject.value),
    ["urn:t:a"],
  );
});

test("a commit runs again when another process removes a quad it keeps", async () => {
  let begins = 0;
  let sneak: (() => Promise<unknown>) | undefined;
  const sql: PostgresSql = {
    unsafe: (query, params) => database.sql.unsafe(query, params),
    begin: async (fn) => {
      begins++;
      const write = sneak;
      sneak = undefined;
      await write?.();
      return await database.sql.begin(fn);
    },
    end: () => Promise.resolve(),
  };
  const { subject, tableName } = await database.world(sql);
  await subject.commit({ insertions: [fact("a")], deletions: [] });
  // Between the commit's lookup and its transaction, another process deletes a.
  sneak = () => database.sql.unsafe(`DELETE FROM ${tableName}`);
  begins = 0;
  await subject.commit({ insertions: [fact("a"), fact("b")], deletions: [] });
  assert.strictEqual(begins, 2);
  assert.deepStrictEqual(
    (await subject.storedQuads()).map((q) => q.subject.value).sort(),
    ["urn:t:a", "urn:t:b"],
  );
  const records = await subject.records();
  assert.deepStrictEqual(
    records.map((record) => record.type),
    ["write", "write", "write"],
  );
});

test("the provenance tables are made once when two stores open at once", async () => {
  const sql = await createPGliteSql();
  try {
    const open = () =>
      createPostgresWorldsSdk({ sql, provenance: { enabled: true } });
    const [first] = await Promise.all([open(), open()]);
    await open();
    await first.import({ source: { kind: "quads", quads: [fact("a")] } });
    const rows = await sql.unsafe<{ version: number }>(
      "SELECT version FROM worlds_schema_version WHERE name = 'worlds_quads_provenance'",
    );
    assert.deepStrictEqual(rows, [{ version: 1 }]);
  } finally {
    await sql.end();
  }
});

test("the SDK records imports and SPARQL updates and reads past states", async () => {
  const sql = await createPGliteSql();
  try {
    const sdk = await createPostgresWorldsSdk({
      sql,
      provenance: { enabled: true },
    });
    await sdk.startHistory();
    const first = await sdk.import({
      source: { kind: "quads", quads: [fact("a", "old")] },
      provenance: { writer: "tester" },
    });
    await sdk.sparql({
      query:
        'DELETE DATA { <urn:t:a> <urn:t:p> "old" } ;' +
        ' INSERT DATA { <urn:t:a> <urn:t:p> "new" }',
    });
    const { results } = await sdk.provenance({ subject: namedNode("urn:t:a") });
    assert.strictEqual(results.length, 1);
    assert.strictEqual(results[0]!.quad.object.value, "new");
    assert.strictEqual(results[0]!.history.supersedes.length, 1);
    const past = await sdk.stateAt({ commitId: first.commitId! });
    assert.deepStrictEqual(
      past.quads.map((q) => q.object.value),
      ["old"],
    );
    const writers = await sql.unsafe<{ writer: string }>(
      "SELECT writer FROM worlds_quads_provenance WHERE commit_id = $1",
      [first.commitId],
    );
    assert.deepStrictEqual(writers, [{ writer: "tester" }]);
  } finally {
    await sql.end();
  }
});

test("erase takes a fact out of search, records and history", async () => {
  const sql = await createPGliteSql();
  try {
    const sdk = await createPostgresWorldsSdk({
      sql,
      provenance: { enabled: true },
      embeddingService: new FakeEmbeddingService(),
      vectorDimensions: 32,
    });
    await sdk.startHistory();
    await sdk.import({
      source: { kind: "quads", quads: [fact("a", "pelican")] },
    });
    await sdk.erase({ quads: [fact("a", "pelican")] });
    const { results } = await sdk.search({ query: "pelican" });
    assert.deepStrictEqual(results ?? [], []);
    const records = await sql.unsafe("SELECT 1 FROM worlds_quads_provenance");
    assert.deepStrictEqual(records, []);
  } finally {
    await sql.end();
  }
});

test("without provenance, the SDK refuses provenance and history", async () => {
  const sql = await createPGliteSql();
  try {
    const sdk = await createPostgresWorldsSdk({ sql });
    await sdk.import({ source: { kind: "quads", quads: [fact("a")] } });
    await rejected(() => sdk.provenance({}), Error, "not configured");
    await rejected(() => sdk.startHistory(), Error, "turn on provenance");
    const tables = await sql.unsafe(
      "SELECT 1 FROM pg_tables WHERE tablename = 'worlds_quads_provenance'",
    );
    assert.deepStrictEqual(tables, []);
  } finally {
    await sql.end();
  }
});

test("a new quad store keeps history before its first import", async () => {
  const sql = await createPGliteSql();
  try {
    const quadStore = new PostgresQuadStore({
      sql,
      provenance: { enabled: true },
    });
    const start = await quadStore.startHistory();
    assert.deepStrictEqual(await quadStore.historyStart(), start);
  } finally {
    await sql.end();
  }
});

test("addQuad and removeQuad are recorded like any commit", async () => {
  const { store, subject } = await database.world();
  await subject.startHistory();
  store.addQuad(fact("a"));
  await store.flush();
  const [added] = await subject.records();
  store.removeQuad(fact("a"));
  await store.flush();
  const types = (await subject.records()).map((record) => record.type);
  assert.deepStrictEqual(types, ["write", "remove"]);
  const past = await subject.stateAt({ commitId: added!.commitId! });
  assert.deepStrictEqual(
    past.quads.map((q) => q.subject.value),
    ["urn:t:a"],
  );
});

test("a provenance query stops reading at its limit", async () => {
  const { store, quadStore } = await database.world();
  await store.applyPatch({
    insertions: [fact("a"), fact("b"), fact("c")],
    deletions: [],
  });
  let read = 0;
  const counting = {
    matchPages: async function* () {
      for await (const quad of store.matchPages()) {
        read++;
        yield quad;
      }
    },
  };
  const { results } = await queryProvenance(
    counting,
    quadStore.provenanceStore!,
    { limit: 1 },
  );
  assert.strictEqual(results.length, 1);
  assert.strictEqual(read, 1);
});

test("a quads table name too long for its provenance tables is refused", async () => {
  const sql = await createPGliteSql();
  try {
    const longest = "q".repeat(47);
    const store = new PostgresRdfjsStore({
      sql,
      tableName: longest,
      provenance: true,
    });
    await store.ensureSchema();
    assert.throws(
      () =>
        new PostgresQuadStore({
          sql,
          tableName: `${longest}q`,
          provenance: { enabled: true },
        }),
      /63 bytes/,
    );
    // Without provenance the name is not checked.
    new PostgresRdfjsStore({ sql, tableName: `${longest}q` });
  } finally {
    await sql.end();
  }
});

test("provenance tables use the SQL stores' suffixes", async () => {
  const sql = await createPGliteSql();
  try {
    await createPostgresWorldsSdk({ sql, provenance: { enabled: true } });
    const rows = await sql.unsafe<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE tablename LIKE 'worlds_quads_%' ORDER BY tablename",
    );
    assert.deepStrictEqual(
      rows.map((row) => row.tablename),
      [
        "worlds_quads_history_removed",
        "worlds_quads_history_start",
        "worlds_quads_provenance",
      ],
    );
  } finally {
    await sql.end();
  }
});

/** starFact has a triple term as its subject, so it has no quad ID. */
const starFact = quad(
  quad(namedNode("urn:t:s"), namedNode("urn:t:p"), literal("o")) as never,
  namedNode("urn:t:said"),
  literal("by me"),
);

test("a quad without an ID is skipped by provenance and kept in past states", async () => {
  const { store, quadStore, subject } = await database.world();
  await subject.startHistory();
  store.addQuad(starFact);
  await store.flush();
  await subject.commit({ insertions: [fact("a")], deletions: [] });
  const { results } = await quadStore.provenanceQuery({});
  assert.deepStrictEqual(
    results.map((result) => result.quad.subject.value),
    ["urn:t:a"],
  );
  const now = await subject.stateAt({ at: new Date().toISOString() });
  assert.strictEqual(now.quads.length, 2);
});

test("a replace import wipes a quad without an ID and records the others", async () => {
  const { store, subject } = await database.world();
  await subject.startHistory();
  store.addQuad(starFact);
  await store.flush();
  await subject.commit({ insertions: [fact("a")], deletions: [] });
  const [added] = await subject.records();
  const replace = { importMode: "replace" } as const;
  await subject.commit({ insertions: [fact("b")], deletions: [] }, replace);
  const types = (await subject.records()).map((record) => record.type);
  assert.deepStrictEqual(types, ["write", "remove", "write"]);
  const past = await subject.stateAt({ commitId: added!.commitId! });
  assert.deepStrictEqual(
    past.quads.map((q) => q.subject.value),
    ["urn:t:a"],
  );
});

test("erase takes out a quad without an ID along with the others", async () => {
  const { store, subject } = await database.world();
  store.addQuad(starFact);
  await store.flush();
  await subject.commit({ insertions: [fact("a")], deletions: [] });
  await subject.erase([starFact, fact("a")]);
  assert.deepStrictEqual(await subject.storedQuads(), []);
  assert.deepStrictEqual(await subject.records(), []);
  store.addQuad(starFact);
  await store.flush();
  await subject.erase([starFact]);
  assert.deepStrictEqual(await subject.storedQuads(), []);
});
