/**
 * Parity suite for @wazootech/worlds-cloudflare (workspace#59, #66, #72) — keeps the
 * D1 backend continuously validated against the shared in-memory reference.
 *
 * Runs the shared fixture corpus with reference = createMemoryWorldsSdk (the
 * portable in-memory reference) and candidate = createCloudflareWorldsSdk over a
 * miniflare D1 binding.
 *
 * Search ordering is compared set-wise (strictSearchOrder: false): FTS5
 * ranking vs scan order is an engine detail, not a parity contract.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createCloudflareWorldsSdk } from "@/cloudflare/mod.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import {
  listFailures,
  parityCorpus,
  runParitySuite,
} from "@wazootech/worlds-sdk/testing";

const disposers: Array<() => Promise<void>> = [];

async function createCloudflareSdkForParity() {
  const substrate = await createTestD1();
  disposers.push(substrate.dispose);
  return createCloudflareWorldsSdk({ database: substrate.database });
}

test("parity suite - cloudflare agrees with the in-memory reference on the corpus", async () => {
  let report;
  try {
    report = await runParitySuite({
      reference: () => createMemoryWorldsSdk(),
      candidate: () => createCloudflareSdkForParity(),
      strictSearchOrder: false,
    });
  } finally {
    for (const dispose of disposers.splice(0)) {
      await dispose();
    }
  }

  assert.deepStrictEqual(
    report.results.length,
    parityCorpus.fixtures.length + parityCorpus.replaceCases.length,
    "every corpus fixture and replace case runs on both",
  );
  // This store splits text at 1000 characters and search returns the pieces; the
  // reference returns the whole literal. Nothing else may differ.
  assert.deepStrictEqual(listFailures(report), [
    'chunkBoundaryWorld: [chunkBoundaryWorld] search case "turquoise hits the long chunk": candidate results differ from reference (query="turquoise")',
  ]);
});
