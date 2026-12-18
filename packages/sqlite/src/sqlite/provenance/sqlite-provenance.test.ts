import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { DataFactory } from "@wazootech/sparql-engine";
import {
  collectQuadsFromStream,
  hashQuad,
} from "@wazootech/worlds-sdk/quad-store";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import type {
  HistoryConformanceSubject,
  ParityReport,
} from "@wazootech/worlds-sdk/testing";
import { SqlProvenanceStore } from "@/sql-core/mod.ts";
import { createSqliteWorldsSdk } from "@/sqlite/create-sqlite-sdk.ts";
import { initializeSqliteSchema } from "@/sqlite/initialize-sqlite-schema.ts";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import { SqliteQuadStore } from "@/sqlite/quad-store/mod.ts";
import { quadKeyFor } from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";
import { quadToPayloadJson } from "@/sqlite/rdfjs-store/quad-payload.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/mod.ts";
import { SqliteConnectionDriver } from "@/sqlite/sqlite-connection-driver.ts";
import { SqliteSchemaBuilder } from "@/sqlite/schema/sqlite-schema-builder.ts";
import {
  keywordOnlySearchQueryBuilder,
  testVectorDimensions,
} from "@/sqlite/sqlite-test-fixtures.ts";
import { createSqliteProvenance } from "./sqlite-provenance.ts";

const { quad, namedNode, literal } = DataFactory;

/** FailingConnection rejects the next batch once, when asked to. */
class FailingConnection extends SqliteConnectionDriver {
  public failNext = false;

  public override batch(
    statements: Parameters<SqliteConnectionDriver["batch"]>[0],
  ): Promise<void> {
    if (!this.failNext) return super.batch(statements);
    this.failNext = false;
    return Promise.reject(new Error("write failed on purpose"));
  }
}

/** openSubject opens an empty in-memory database with provenance on. */
async function openSubject(): Promise<HistoryConformanceSubject> {
  const db = createNodeSqliteHandle(":memory:");
  const store = new SqliteStore({ path: ":memory:", db });
  const connection = new FailingConnection(db);
  const schema = new SqliteSchemaBuilder(testVectorDimensions, {
    vectorSupported: false,
  });
  await initializeSqliteSchema(connection, schema, true);
  const searchQueryBuilder = keywordOnlySearchQueryBuilder;
  const quadStore = new SqliteQuadStore({
    connection,
    store,
    searchQueryBuilder,
    provenance: { enabled: true },
  });
  const { history } = createSqliteProvenance({
    connection,
    store,
    searchQueryBuilder,
  });
  const records = new SqlProvenanceStore({ connection });
  return {
    commit: (patch, context) =>
      quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context),
    storedQuads: () => collectQuadsFromStream(store.match()),
    records: () => records.list(),
    failNextWrite: () => {
      connection.failNext = true;
    },
    startHistory: () => history.startHistory(),
    stopHistory: () => history.stopHistory(),
    stateAt: (request) => history.stateAt(request),
    erase: (quads) => history.erase({ quads }),
  };
}

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("sqlite provenance: passes the SDK's provenance conformance suite", async () => {
  const report = await runProvenanceConformanceSuite({
    create: openSubject,
    randomCommits: 60,
  });
  assertEquals(failures(report), []);
});

test("sqlite provenance: passes the SDK's history conformance suite", async () => {
  const report = await runHistoryConformanceSuite({
    create: openSubject,
    randomCommits: 60,
  });
  assertEquals(failures(report), []);
});

const fact = (value: string) =>
  quad(namedNode("urn:car"), namedNode("urn:color"), literal(value));

const importOf = (values: string[], mode?: "replace") => ({
  source: { kind: "quads" as const, quads: values.map(fact) },
  mode,
});

test("sqlite provenance: a failed write leaves no records and no quads", async () => {
  const subject = await openSubject();
  await subject.commit({ insertions: [fact("red")], deletions: [] });
  subject.failNextWrite!();
  await assertRejects(() =>
    subject.commit({ insertions: [fact("blue")], deletions: [fact("red")] }),
  );
  const records = await subject.records();
  assertEquals(
    records.map((record) => record.type),
    ["write"],
  );
  assertEquals((await subject.storedQuads()).length, 1);
});

test("sqlite provenance: works through the public SDK", async () => {
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    loadVectorExtension: false,
    provenance: { enabled: true },
  });
  try {
    await sdk.startHistory();
    const first = await sdk.import(importOf(["red"]));
    const second = await sdk.import(importOf(["blue"], "replace"));
    assertEquals(typeof first.commitId, "string");
    assertEquals(typeof second.commitId, "string");
    const { results } = await sdk.provenance({ subject: namedNode("urn:car") });
    assertEquals(results.length, 1);
    assertEquals(results[0]!.history.supersedes.length, 1);
    const before = await sdk.stateAt({ commitId: first.commitId! });
    assertEquals(
      before.quads.map((q) => q.object.value),
      ["red"],
    );
    assertEquals((await sdk.import(importOf(["blue"]))).commitId, undefined);
  } finally {
    sdk.close();
  }
});

test("sqlite provenance: a table from before quad_id opens, gains it, and has no made-up records", async () => {
  const db = createNodeSqliteHandle(":memory:");
  db.exec(
    "CREATE TABLE quads (skey TEXT NOT NULL, pkey TEXT NOT NULL," +
      " okey TEXT NOT NULL, gkey TEXT NOT NULL, payload TEXT NOT NULL," +
      " PRIMARY KEY (skey, pkey, okey, gkey)) STRICT;" +
      "CREATE TABLE worlds_schema_version (name TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;" +
      "INSERT INTO worlds_schema_version VALUES ('quads', 1);",
  );
  db.prepare("INSERT INTO quads VALUES (?, ?, ?, ?, ?)").run(
    ...quadKeyFor(fact("red")),
    quadToPayloadJson(fact("red")),
  );
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    db,
    loadVectorExtension: false,
    provenance: { enabled: true },
  });
  const row = db.prepare("SELECT quad_id FROM quads").get() as {
    quad_id: string;
  };
  assertEquals(row.quad_id, hashQuad(fact("red")));
  const { results } = await sdk.provenance({ subject: namedNode("urn:car") });
  assertEquals(results.length, 1);
  assertEquals(results[0]!.records, []);
  const { commitId } = await sdk.import(importOf(["blue"], "replace"));
  const records = await sdk.provenance({ subject: namedNode("urn:car") });
  assertEquals(records.results[0]!.records[0]?.commitId, commitId);
  sdk.close();
});

test("sqlite provenance: off by default, provenance and history calls say so", async () => {
  const sdk = await createSqliteWorldsSdk({
    path: ":memory:",
    loadVectorExtension: false,
  });
  try {
    await assertRejects(
      () => sdk.provenance({}),
      Error,
      "Provenance is not configured.",
    );
    for (const call of [() => sdk.startHistory(), () => sdk.historyStart()]) {
      await assertRejects(
        call,
        Error,
        "History is not configured: turn on provenance.",
      );
    }
  } finally {
    sdk.close();
  }
});
