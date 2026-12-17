import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_D1_MAX_WRITE_BATCH_SIZE } from "@/cloudflare/d1/d1-batch-executor.ts";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { writeBatches } from "./backfill-once.ts";

const statement = (sql: string): D1Statement => ({ sql, args: [] });

test("writeBatches fills each later batch to the limit, with the count last", () => {
  const first = [statement("first")];
  const count = statement("count");
  const room = DEFAULT_D1_MAX_WRITE_BATCH_SIZE - 1;
  const rest = Array.from({ length: room * 2 }, (_, n) => statement(`${n}`));
  const batches = writeBatches(first, rest, count);
  assert.equal(batches.length, 3);
  assert.equal(batches[0], first);
  for (const batch of batches.slice(1)) {
    assert.equal(batch.length, DEFAULT_D1_MAX_WRITE_BATCH_SIZE);
    assert.equal(batch.at(-1), count);
  }
  assert.deepEqual(
    batches.slice(1).flatMap((batch) => batch.slice(0, -1)),
    rest,
  );
  assert.deepEqual(writeBatches(first, [], count), [first]);
});
