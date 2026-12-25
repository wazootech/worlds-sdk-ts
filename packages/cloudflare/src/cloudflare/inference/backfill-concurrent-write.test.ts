import assert from "node:assert/strict";
import { test } from "node:test";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  ConcurrentWriteError,
  MAX_COMMIT_ATTEMPTS,
} from "@/cloudflare/commit/retry-on-conflict.ts";
import { holdBatch } from "@/cloudflare/provenance/provenance-test-helpers.ts";
import {
  dataRows,
  openWorld,
  withD1,
} from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { backfillInference } from "./backfill-inference.ts";

/** Enough members of one class that their inferred types take two batches. */
const MEMBERS = 2_100;
const members = Array.from(
  { length: MEMBERS },
  (_, n) => `ex:m${n} a ex:Dog .`,
).join("\n");

/** openBoth opens one world twice. Only what `on` writes is reasoned over. */
async function openBoth(d1: TestD1, worldId?: string) {
  const off = await openWorld(d1, { worldId });
  const on = await openWorld(d1, { worldId, inference: { enabled: true } });
  return { off, on };
}

/**
 * duringBackfill holds the backfill's `nth` write batch, runs `write` while it
 * waits, then lets the backfill finish.
 */
async function duringBackfill(
  d1: TestD1,
  nth: number,
  write: () => Promise<void>,
  worldId?: string,
) {
  const { database, reached, release } = holdBatch(d1.database, nth);
  const pending = backfillInference({ database, worldId });
  pending.catch(() => {});
  const early = await Promise.race([
    reached.then(() => false),
    pending.then(() => true),
  ]);
  assert.equal(early, false, "the backfill ended before that batch");
  await write();
  release();
  return await pending;
}

for (const worldId of [undefined, "world-a"]) {
  const scope = worldId ?? "unscoped";

  test(`a write before the backfill's first batch keeps its inferred facts (${scope})`, () =>
    withD1(async (d1) => {
      const { off, on } = await openBoth(d1, worldId);
      await off.update(
        "INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal . ex:fido a ex:Dog }",
      );
      const report = await duringBackfill(
        d1,
        0,
        () => on.update("INSERT DATA { ex:rex a ex:Dog }"),
        worldId,
      );
      const rows = await dataRows(d1);
      assert.ok(rows.includes("rex type Animal"));
      assert.ok(rows.includes("fido type Animal"));
      assert.equal(report.assertedQuads, 3);
    }));
}

/** The hosted service scopes every world, so these slower tests do too. */
const WORLD = "world-a";

test(`a write between the backfill's batches leaves no stale inferred fact`, () =>
  withD1(async (d1) => {
    const { off, on } = await openBoth(d1, WORLD);
    await off.importTurtle(`ex:Dog rdfs:subClassOf ex:Animal . ${members}`);
    // One member of each batch: the second would come back with the held one.
    const last = MEMBERS - 1;
    const report = await duringBackfill(
      d1,
      1,
      () => on.update(`DELETE DATA { ex:m0 a ex:Dog . ex:m${last} a ex:Dog }`),
      WORLD,
    );
    const rows = await dataRows(d1);
    assert.equal(rows.includes("m0 type Animal"), false);
    assert.equal(rows.includes(`m${last} type Animal`), false);
    assert.equal(report.derivedWritten, MEMBERS - 2);
    assert.equal(rows.length, 1 + 2 * (MEMBERS - 2));
  }));

test(`a write between the backfill's batches keeps its inferred facts`, () =>
  withD1(async (d1) => {
    const { off, on } = await openBoth(d1, WORLD);
    await off.importTurtle(`ex:Dog rdfs:subClassOf ex:Animal . ${members}`);
    const report = await duringBackfill(
      d1,
      1,
      () => on.update("INSERT DATA { ex:rex a ex:Dog }"),
      WORLD,
    );
    assert.ok((await dataRows(d1)).includes("rex type Animal"));
    assert.equal(report.derivedWritten, MEMBERS + 1);
  }));

test("a backfill that a write interrupts every time gives up", () =>
  withD1(async (d1) => {
    const { off, on } = await openBoth(d1);
    await off.update(
      "INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal . ex:fido a ex:Dog }",
    );
    let sent = 0;
    const database: D1DatabaseLike = {
      prepare: (sql) => d1.database.prepare(sql),
      exec: (sql) => d1.database.exec(sql),
      batch: async (statements) => {
        await on.update(`INSERT DATA { ex:dog${sent++} a ex:Dog }`);
        return await d1.database.batch(statements);
      },
    };
    await assert.rejects(backfillInference({ database }), ConcurrentWriteError);
    assert.equal(sent, MAX_COMMIT_ATTEMPTS);
    // The backfill wrote nothing, and the commits' own inferred facts are all there.
    const rows = await dataRows(d1);
    assert.equal(rows.includes("fido type Animal"), false);
    for (let n = 0; n < sent; n++)
      assert.ok(rows.includes(`dog${n} type Animal`));
  }));
