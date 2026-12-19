/**
 * Layer 2 parity suite (workspace#64, #72) — runs the shared fixture corpus
 * with reference = createMemoryWorldsSdk (the portable in-memory reference) and
 * candidate = createSqliteWorldsSdk over the materialized L2 surface (FTS5 keyword
 * search + optional sqlite-vec hybrid, the shared commit core, quad store).
 *
 * Search ordering is compared set-wise (strictSearchOrder: false): bm25
 * ranking vs scan order is an engine detail, not a parity contract.
 */
import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import {
  listFailures,
  parityCorpus,
  runParitySuite,
} from "@wazootech/worlds-sdk/testing";
import { createSqliteWorldsSdk } from "./create-sqlite-sdk.ts";

function createSqliteWorldsSdkForParity() {
  return createSqliteWorldsSdk({ path: ":memory:" });
}

test("parity suite - createSqliteWorldsSdk agrees with the in-memory reference on the corpus", async () => {
  const report = await runParitySuite({
    reference: () => createMemoryWorldsSdk(),
    candidate: () => createSqliteWorldsSdkForParity(),
    strictSearchOrder: false,
  });

  assertEquals(
    report.results.length,
    parityCorpus.fixtures.length + parityCorpus.replaceCases.length,
    "every corpus fixture and replace case runs on both",
  );
  // This store splits text at 1000 characters and search returns the pieces; the
  // reference returns the whole literal. Nothing else may differ.
  assertEquals(listFailures(report), [
    'chunkBoundaryWorld: [chunkBoundaryWorld] search case "turquoise hits the long chunk": candidate results differ from reference (query="turquoise")',
  ]);
});
