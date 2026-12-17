/**
 * Reference-side parity suite (workspace#67, #72) — keeps the L2 reference
 * continuously validated in CI, mirroring worlds-sqlite's suite.
 *
 * Runs the shared fixture corpus with reference = createMemoryWorldsSdk (the
 * portable in-memory reference) and candidate = createLibsqlWorldsSdk over
 * :memory:.
 *
 * Exemptions (explicit, documented on workspace#72 — never silent):
 *   - chunkBoundaryWorld is excluded via the harness's fixtures override:
 *     libsql chunks literals at 1000 chars (the chunker divergence); memory
 *     has no chunker, so chunk-derived search ids/text cannot be compared.
 *
 * Search ordering is compared set-wise (strictSearchOrder: false): bm25
 * ranking vs scan order is an engine detail, not a parity contract.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { createLibsqlWorldsSdk } from "@/libsql/mod.ts";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import { parityCorpus, runParitySuite } from "@wazootech/worlds-sdk/testing";

const EXEMPT_FIXTURES = new Set(["chunkBoundaryWorld"]);

function createLibsqlWorldsSdkForParity() {
  const client = createClient({ url: ":memory:" });
  return createLibsqlWorldsSdk({ client });
}

test("parity suite - libsql agrees with the in-memory reference on the corpus", async () => {
  const fixtures = parityCorpus.fixtures.filter(
    (fixture) => !EXEMPT_FIXTURES.has(fixture.name),
  );

  const report = await runParitySuite({
    reference: () => createMemoryWorldsSdk(),
    candidate: () => createLibsqlWorldsSdkForParity(),
    fixtures,
    strictSearchOrder: false,
  });

  assert.deepStrictEqual(
    report.results.length,
    fixtures.length + parityCorpus.replaceCases.length,
    "every non-exempted corpus fixture and replace case runs on both",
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
});
