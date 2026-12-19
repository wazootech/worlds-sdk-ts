/**
 * Runs the SDK's provenance and history conformance suites against Postgres's
 * real commit path, over PGlite, as RdfjsQuadStore and D1 run them.
 */
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import type { ParityReport } from "@wazootech/worlds-sdk/testing";
import { ProvenanceDatabase } from "@/postgres/testing/postgres-provenance-subject.ts";

let database: ProvenanceDatabase;
before(async () => {
  database = await ProvenanceDatabase.open();
});
after(async () => {
  await database.close();
});

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("Postgres passes every provenance conformance case", async () => {
  const report = await runProvenanceConformanceSuite({
    create: async () => (await database.world()).subject,
  });
  assert.deepStrictEqual(failures(report), []);
  assert.strictEqual(report.results.length, 9, report.notes?.join("; "));
});

test("Postgres passes every history conformance case", async () => {
  const report = await runHistoryConformanceSuite({
    create: async () => (await database.world()).subject,
  });
  assert.deepStrictEqual(failures(report), []);
  assert.strictEqual(report.results.length, 9, report.notes?.join("; "));
});

test("Postgres passes the provenance suite with history on", async () => {
  const report = await runProvenanceConformanceSuite({
    randomCommits: 50,
    create: async () => {
      const { subject } = await database.world();
      await subject.startHistory();
      return subject;
    },
  });
  assert.deepStrictEqual(failures(report), []);
});
