import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import type { ParityReport } from "@wazootech/worlds-sdk/testing";
import { DataFactory } from "n3";
import { createLibsqlWorldsSdk } from "@/libsql/create-libsql-sdk.ts";
import { openSubject } from "./provenance-test-subject.ts";

const { quad, namedNode, literal } = DataFactory;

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
