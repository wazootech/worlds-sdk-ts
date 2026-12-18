/**
 * Phase-4 parity suite seed (workspace#64, #72) — copied from the sdk's
 * proving-ground test (worlds-sdk-ts/src/testing/run-parity-suite.sqlite.test.ts,
 * landed in worlds-sdk-ts#178).
 *
 * Runs the shared fixture corpus with the zero-dependency reference —
 * @wazootech/worlds-sdk/memory's createMemoryWorldsSdk — against SqliteStore, the durable
 * store this backend ships (the same topology client-integration.test.ts
 * proves end to end). No libsql anywhere in the run. The libsql-reference
 * comparison lands when the shared harness grows its reference fixtures.
 *
 * Search ordering is compared set-wise (strictSearchOrder: false): scan-based
 * keyword search order is a store implementation detail, not a parity contract.
 */
import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import { parityCorpus, runParitySuite } from "@wazootech/worlds-sdk/testing";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";

function createSqliteWorldsSdk(): WorldsSdk {
  const store = new SqliteStore({ path: ":memory:" });
  return new WorldsSdk({
    quadStore: new RdfjsQuadStore({ store }),
    sparqlEngine: new WazooSparqlEngine({
      store,
      createTransaction: () => store.createTransaction(),
    }),
    searchIndex: new RdfjsSearchIndex(store),
  });
}

test("parity suite - SqliteStore agrees with the in-memory reference on the full corpus", async () => {
  const report = await runParitySuite({
    reference: () => createMemoryWorldsSdk(),
    candidate: () => createSqliteWorldsSdk(),
    strictSearchOrder: false,
  });

  assertEquals(
    report.results.length,
    parityCorpus.fixtures.length + parityCorpus.replaceCases.length,
    "every corpus fixture and replace case runs on both stores",
  );
  assertEquals(
    report.ok,
    true,
    report.results
      .map(
        (r) =>
          `${r.name}: ${r.failures.join("; ")}` +
          `${r.notes ? ` [notes: ${r.notes.join("; ")}]` : ""}`,
      )
      .join("\n"),
  );

  // The reference-gated fixtures must be clean on both stores — any
  // divergence there is a real parity break, not a declared-category note.
  const referenceGated = report.results.filter(
    (r) => r.name !== "rdfStarWorld",
  );
  for (const result of referenceGated) {
    assertEquals(
      result.ok,
      true,
      `${result.name}: ${result.failures.join("; ")}`,
    );
    assertEquals(result.notes, undefined, `${result.name} must have no notes`);
  }
});
