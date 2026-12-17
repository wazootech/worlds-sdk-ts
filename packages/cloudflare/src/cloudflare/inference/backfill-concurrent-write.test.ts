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

/** The backfill's write batches: 0 clears the inferred rows, 1 writes the first of them. */
const CLEAR = 0;
const FIRST_WRITE = 1;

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
  await Promise.race([reached, pending]);
  await write();
  release();
  return await pending;
}

for (const worldId of [undefined, "world-a"]) {
  const scope = worldId ?? "unscoped";
  const options = { worldId, inference: { enabled: true } };

  test(`a write before the backfill clears keeps its inferred facts (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, options);
      await world.update("INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal }");
      await duringBackfill(
        d1,
        CLEAR,
        () => world.update("INSERT DATA { ex:rex a ex:Dog }"),
        worldId,
      );
      assert.ok((await dataRows(d1)).includes("rex type Animal"));
    }));

  test(`a write between the backfill's batches leaves no stale inferred fact (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, options);
      await world.update(
        "INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal . ex:rex a ex:Dog }",
      );
      await duringBackfill(
        d1,
        FIRST_WRITE,
        () => world.update("DELETE DATA { ex:rex a ex:Dog }"),
        worldId,
      );
      assert.deepEqual(await dataRows(d1), ["Dog subClassOf Animal"]);
    }));

  test(`a write between the backfill's batches keeps its inferred facts (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, options);
      await world.update("INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal }");
      const report = await duringBackfill(
        d1,
        FIRST_WRITE,
        () => world.update("INSERT DATA { ex:rex a ex:Dog }"),
        worldId,
      );
      assert.ok((await dataRows(d1)).includes("rex type Animal"));
      assert.deepEqual(report.assertedQuads, 2);
    }));
}

test("a backfill that a write interrupts every time gives up", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, { inference: { enabled: true } });
    await world.update("INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal }");
    let sent = 0;
    const database: D1DatabaseLike = {
      prepare: (sql) => d1.database.prepare(sql),
      exec: (sql) => d1.database.exec(sql),
      batch: async (statements) => {
        await world.update(`INSERT DATA { ex:dog${sent++} a ex:Dog }`);
        return await d1.database.batch(statements);
      },
    };
    await assert.rejects(backfillInference({ database }), ConcurrentWriteError);
    assert.equal(sent, MAX_COMMIT_ATTEMPTS);
    // Nothing was cleared: the commits' own inferred facts are all there.
    const rows = await dataRows(d1);
    for (let n = 0; n < sent; n++)
      assert.ok(rows.includes(`dog${n} type Animal`));
  }));
