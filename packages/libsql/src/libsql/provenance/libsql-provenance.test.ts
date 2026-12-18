import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import type {
  HistoryConformanceSubject,
  ParityReport,
} from "@wazootech/worlds-sdk/testing";
import { SqlProvenanceStore } from "@wazootech/worlds-sqlite/sql-core";
import { DataFactory } from "n3";
import { createLibsqlWorldsSdk } from "@/libsql/create-libsql-sdk.ts";
import { initializeLibsqlSchema } from "@/libsql/initialize-libsql-schema.ts";
import { LibsqlConnectionDriver } from "@/libsql/libsql-connection-driver.ts";
import {
  testLibsqlSchemaBuilder,
  testLibsqlSearchQueryBuilder,
} from "@/libsql/libsql-test-fixtures.ts";
import { LibsqlQuadStore } from "@/libsql/quad-store/mod.ts";
import { LibsqlRdfjsStore } from "@/libsql/rdfjs-store/mod.ts";
import { createLibsqlProvenance } from "./libsql-provenance.ts";

const { quad, namedNode, literal } = DataFactory;

/** FailingConnection rejects the next batch once, when asked to. */
class FailingConnection extends LibsqlConnectionDriver {
  public failNext = false;

  public override batch(
    statements: Parameters<LibsqlConnectionDriver["batch"]>[0],
  ): Promise<void> {
    if (!this.failNext) return super.batch(statements);
    this.failNext = false;
    return Promise.reject(new Error("write failed on purpose"));
  }
}

/** openSubject opens an empty in-memory database with provenance on. */
async function openSubject(): Promise<HistoryConformanceSubject> {
  const connection = new FailingConnection(createClient({ url: ":memory:" }));
  await initializeLibsqlSchema(connection, testLibsqlSchemaBuilder, true);
  const store = new LibsqlRdfjsStore({ connection });
  const searchQueryBuilder = testLibsqlSearchQueryBuilder;
  const quadStore = new LibsqlQuadStore({
    connection,
    store,
    searchQueryBuilder,
    provenance: { enabled: true },
  });
  const { history } = createLibsqlProvenance({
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

test("libsql provenance: passes the SDK's provenance conformance suite", async () => {
  const report = await runProvenanceConformanceSuite({
    create: openSubject,
    randomCommits: 60,
  });
  assert.deepEqual(failures(report), []);
  assert.ok(report.results.every((result) => result.ok));
});

test("libsql provenance: passes the SDK's history conformance suite", async () => {
  const report = await runHistoryConformanceSuite({
    create: openSubject,
    randomCommits: 60,
  });
  assert.deepEqual(failures(report), []);
});

const fact = (value: string) =>
  quad(namedNode("urn:car"), namedNode("urn:color"), literal(value));

const importOf = (values: string[], mode?: "replace") => ({
  source: { kind: "quads" as const, quads: values.map(fact) },
  mode,
});

test("libsql provenance: a failed write leaves no records and no quads", async () => {
  const subject = await openSubject();
  await subject.commit({ insertions: [fact("red")], deletions: [] });
  subject.failNextWrite!();
  await assert.rejects(
    subject.commit({ insertions: [fact("blue")], deletions: [fact("red")] }),
  );
  const records = await subject.records();
  assert.deepEqual(
    records.map((record) => record.type),
    ["write"],
  );
  assert.equal((await subject.storedQuads()).length, 1);
});

test("libsql provenance: works through the public SDK", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({
    client,
    vectorDimensions: 32,
    provenance: { enabled: true },
  });
  await sdk.startHistory();
  const first = await sdk.import(importOf(["red"]));
  const second = await sdk.import(importOf(["blue"], "replace"));
  assert.ok(first.commitId && second.commitId);
  const { results } = await sdk.provenance({ subject: namedNode("urn:car") });
  assert.equal(results.length, 1);
  assert.equal(results[0]!.history.supersedes.length, 1);
  const before = await sdk.stateAt({ commitId: first.commitId });
  assert.deepEqual(
    before.quads.map((q) => q.object.value),
    ["red"],
  );
  assert.equal((await sdk.import(importOf(["blue"]))).commitId, undefined);
});

test("libsql provenance: a database from before it opens, gains the tables, and has no made-up records", async () => {
  const client = createClient({ url: ":memory:" });
  const old = await createLibsqlWorldsSdk({ client, vectorDimensions: 32 });
  await old.import(importOf(["red"]));
  const sdk = await createLibsqlWorldsSdk({
    client,
    vectorDimensions: 32,
    provenance: { enabled: true },
  });
  const { results } = await sdk.provenance({ subject: namedNode("urn:car") });
  assert.equal(results.length, 1);
  assert.deepEqual(results[0]!.records, []);
  await createLibsqlWorldsSdk({
    client,
    vectorDimensions: 32,
    provenance: { enabled: true },
  });
});

test("libsql provenance: a commit after erasing the newest record still counts as since the start", async () => {
  const subject = await openSubject();
  await subject.commit({ insertions: [fact("red")], deletions: [] });
  await subject.startHistory();
  await subject.erase([fact("red")]);
  await subject.commit({ insertions: [fact("blue")], deletions: [] });
  const [record] = await subject.records();
  const { quads } = await subject.stateAt({ commitId: record!.commitId });
  assert.deepEqual(
    quads.map((q) => q.object.value),
    ["blue"],
  );
});

test("libsql provenance: off by default, provenance and history calls say so", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client, vectorDimensions: 32 });
  await assert.rejects(() => sdk.provenance({}), {
    message: "Provenance is not configured.",
  });
  for (const call of [() => sdk.startHistory(), () => sdk.historyStart()]) {
    await assert.rejects(call, {
      message: "History is not configured: turn on provenance.",
    });
  }
});
