/**
 * Phase-4 parity suite (workspace#65, #72) — consumes the shared
 * @wazootech/worlds-sdk/testing harness with the zero-dependency in-memory reference
 * (@wazootech/worlds-sdk/memory's createMemoryWorldsSdk) against the postgres SDK facade
 * (createPostgresWorldsSdk over the real PostgresRdfjsStore, PGlite substrate).
 *
 * Every candidate factory call gets a fresh in-memory PGlite instance, so
 * no state leaks between cases or between the round-trip's two stores.
 *
 * Search ordering is compared set-wise (strictSearchOrder: false):
 * SQL keyword-scan order is a store implementation detail, not a parity
 * contract.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { parityCorpus, runParitySuite } from "@wazootech/worlds-sdk/testing";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createPostgresWorldsSdk } from "@/postgres/sdk/mod.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";

async function createFreshPostgresWorldsSdk(): Promise<WorldsSdkInterface> {
  const sql = await createPGliteSql();
  return await createPostgresWorldsSdk({ sql });
}

test("parity suite - @wazootech/worlds-postgres agrees with the in-memory reference on the full corpus", async () => {
  const report = await runParitySuite({
    reference: () => createMemoryWorldsSdk(),
    candidate: () => createFreshPostgresWorldsSdk(),
    strictSearchOrder: false,
  });

  assert.deepStrictEqual(
    report.results.length,
    parityCorpus.fixtures.length + parityCorpus.replaceCases.length,
    "every corpus fixture and replace case runs on both stores",
  );
  assert.deepStrictEqual(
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

  // Every fixture is reference-gated since worlds-sdk 0.11.8, including
  // rdfStarWorld (triple terms) and typedLiteralsWorld (direction), so any
  // divergence is a real parity break, not a declared-category note.
  for (const result of report.results) {
    assert.deepStrictEqual(
      result.ok,
      true,
      `${result.name}: ${result.failures.join("; ")}`,
    );
    assert.deepStrictEqual(
      result.notes,
      undefined,
      `${result.name} must have no notes`,
    );
  }
});
