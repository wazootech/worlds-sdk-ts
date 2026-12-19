/** An embedded replica: reads come from a local file, writes go to the server. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "@libsql/client";
import { DataFactory } from "n3";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import { createLibsqlWorldsSdk } from "@/libsql/create-libsql-sdk.ts";
import { openSubject } from "@/libsql/provenance/provenance-test-subject.ts";
import { emptied, openReplica, type Replica, skip } from "./open-server.ts";

const { quad, namedNode, literal } = DataFactory;

const importOf = (subject: string, value: string) => ({
  source: {
    kind: "quads" as const,
    quads: [
      quad(namedNode(`urn:${subject}`), namedNode("urn:p"), literal(value)),
    ],
  },
});

const open = (client: Client) =>
  createLibsqlWorldsSdk({
    client,
    vectorDimensions: 32,
    provenance: { enabled: true },
  });

test(
  "embedded replica: a world written through it is on the server, and the other way round",
  { skip },
  async () => {
    const server = await emptied();
    const replica = await openReplica();
    try {
      const local = await open(replica.client);
      await local.import(importOf("car", "red paint"));
      // The replica reads its own write without a sync.
      assert.equal((await local.search({ query: "red" })).results?.length, 1);

      const remote = await open(server);
      assert.equal((await remote.search({ query: "red" })).results?.length, 1);
      await remote.sparql({
        query:
          'DELETE { ?s <urn:p> ?o } INSERT { ?s <urn:p> "blue paint" } WHERE { ?s <urn:p> ?o }',
      });

      await replica.client.sync();
      assert.equal((await local.search({ query: "red" })).results?.length, 0);
      assert.equal((await local.search({ query: "blue" })).results?.length, 1);
      const { results } = await local.provenance({
        subject: namedNode("urn:car"),
      });
      assert.deepEqual(
        results.map((r) => [r.quad.object.value, r.history.supersedes.length]),
        [["blue paint", 1]],
      );
    } finally {
      await replica.close();
    }
  },
);

test(
  "embedded replica: passes the provenance and history suites",
  { skip },
  async () => {
    const replicas: Replica[] = [];
    const create = async () => {
      await emptied();
      const replica = await openReplica();
      replicas.push(replica);
      return openSubject({ client: replica.client });
    };
    try {
      const options = { create, randomCommits: 10 };
      const reports = [
        await runProvenanceConformanceSuite(options),
        await runHistoryConformanceSuite(options),
      ];
      assert.deepEqual(
        reports.flatMap((report) =>
          report.results.flatMap((r) =>
            r.failures.map((f) => `${r.name}: ${f}`),
          ),
        ),
        [],
      );
    } finally {
      for (const replica of replicas) await replica.close();
    }
  },
);
