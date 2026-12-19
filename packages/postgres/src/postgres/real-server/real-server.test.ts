/**
 * Runs against a real Postgres through postgres.js, the client the README names.
 * PGlite has one connection and its own driver, so it can't show locking,
 * deadlock or encoding bugs. Set WORLDS_POSTGRES_URL to run these (CI does).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine";
import {
  checkConcurrentWriters,
  type ParityReport,
  runCommitConformanceSuite,
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import { createPostgresWorldsSdk } from "@/postgres/sdk/mod.ts";
import { createPostgresCommitHarness } from "@/postgres/testing/postgres-commit-subject.ts";
import { ProvenanceDatabase } from "@/postgres/testing/postgres-provenance-subject.ts";
import { openServer, SERVER_URL, type TestServer } from "./open-server.ts";

const { quad, namedNode, literal } = DataFactory;
const WRITERS = 4;

const fact = (subject: string, value: string) =>
  quad(namedNode(`urn:${subject}`), namedNode("urn:p"), literal(value));

const importOf = (quads: ReturnType<typeof fact>[]) => ({
  source: { kind: "quads" as const, quads },
});

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

/** onServer runs a test in its own schema, and skips it without a server. */
function onServer(name: string, run: (server: TestServer) => Promise<void>) {
  test(`real Postgres: ${name}`, { skip: !SERVER_URL }, async () => {
    const server = await openServer();
    try {
      await run(server);
    } finally {
      await server.close();
    }
  });
}

onServer("a world round-trips through the public SDK", async (server) => {
  const sql = server.connect();
  const sdk = await createPostgresWorldsSdk({
    sql,
    provenance: { enabled: true },
  });
  await sdk.startHistory();
  const { commitId } = await sdk.import(importOf([fact("car", 'a "b" \\ |')]));
  await sdk.sparql({
    query:
      'DELETE { ?s <urn:p> ?o } INSERT { ?s <urn:p> "blue" } WHERE { ?s <urn:p> ?o }',
  });
  const { results } = await sdk.provenance({ subject: namedNode("urn:car") });
  assert.deepStrictEqual(
    results.map((r) => [r.quad.object.value, r.history.supersedes.length]),
    [["blue", 1]],
  );
  const { quads } = await sdk.stateAt({ commitId: commitId! });
  assert.deepStrictEqual(
    quads.map((q) => q.object.value),
    ['a "b" \\ |'],
  );
  // A payload the driver encoded twice is a JSON string, which SQL can't look into.
  const rows = await sql.unsafe<{ type: string }>(
    "SELECT DISTINCT jsonb_typeof(payload) AS type FROM worlds_quads",
  );
  assert.deepStrictEqual(
    rows.map((row) => row.type),
    ["object"],
  );
});

onServer("passes the provenance and history suites", async (server) => {
  const database = await ProvenanceDatabase.open(server.connect());
  const create = async () => (await database.world()).subject;
  const options = { create, randomCommits: 60 };
  assert.deepStrictEqual(
    [
      ...failures(await runProvenanceConformanceSuite(options)),
      ...failures(await runHistoryConformanceSuite(options)),
    ],
    [],
  );
});

test(
  "real Postgres: passes the commit suite, search rows included",
  { skip: !SERVER_URL },
  async () => {
    const servers: TestServer[] = [];
    try {
      const report = await runCommitConformanceSuite({
        create: async ({ embeddingService, searchIndexOnImport }) => {
          const server = await openServer();
          servers.push(server);
          const harness = await createPostgresCommitHarness(
            embeddingService,
            searchIndexOnImport,
            server.connect(),
          );
          return harness.subject;
        },
        contract: {
          atomic: true,
          embeddingFailure: "throws",
          replaceImportFailure: "keeps-old-graph",
          defaultSearchIndexOnImport: "incremental",
        },
      });
      assert.deepStrictEqual(failures(report), []);
    } finally {
      for (const server of servers) await server.close();
    }
  },
);

for (const enabled of [false, true]) {
  onServer(
    `many processes can open an empty database at once (provenance ${enabled})`,
    async (server) => {
      const opened = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          createPostgresWorldsSdk({
            sql: server.connect(),
            provenance: { enabled },
          }),
        ),
      );
      assert.deepStrictEqual(
        opened.flatMap((r) =>
          r.status === "rejected" ? [String(r.reason)] : [],
        ),
        [],
      );
    },
  );

  onServer(
    `overlapping imports all succeed (provenance ${enabled})`,
    async (server) => {
      const sdks = [];
      for (let i = 0; i < WRITERS; i++) {
        const sql = server.connect();
        sdks.push(
          await createPostgresWorldsSdk({ sql, provenance: { enabled } }),
        );
      }
      const facts = Array.from({ length: 3000 }, (_, i) => fact(`s${i}`, "v"));
      // Half write the same facts in the opposite order, which deadlocks row by row.
      const imports = sdks.flatMap((sdk, i) =>
        Array.from({ length: 5 }, () =>
          sdk.import(importOf(i % 2 ? facts : [...facts].reverse())),
        ),
      );
      const settled = await Promise.allSettled(imports);
      assert.deepStrictEqual(
        settled.flatMap((r) =>
          r.status === "rejected" ? [String(r.reason)] : [],
        ),
        [],
      );
    },
  );
}

onServer("several processes keep one true history", async (server) => {
  const database = await ProvenanceDatabase.open(server.connect());
  const { tableName } = await database.world();
  const writers = [];
  for (let i = 0; i < WRITERS; i++) {
    writers.push((await database.world(server.connect(), tableName)).subject);
  }
  assert.deepStrictEqual(await checkConcurrentWriters(writers), []);
});
