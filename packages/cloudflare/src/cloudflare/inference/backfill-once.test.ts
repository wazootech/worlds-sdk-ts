import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_D1_MAX_WRITE_BATCH_SIZE } from "@/cloudflare/d1/d1-batch-executor.ts";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { writeBatches } from "./backfill-once.ts";

const statement = (sql: string): D1Statement => ({ sql, args: [] });

test("writeBatches fills each batch to the limit, with one check and later counts", () => {
  const check = statement("check");
  const count = statement("count");
  const room = DEFAULT_D1_MAX_WRITE_BATCH_SIZE - 1;
  const changes = Array.from({ length: room * 2 }, (_, n) => statement(`${n}`));
  assert.deepEqual(writeBatches(check, changes, count), [
    [check, ...changes.slice(0, room)],
    [...changes.slice(room), count],
  ]);
  assert.deepEqual(writeBatches(check, changes.slice(0, 1), count), [
    [check, changes[0]],
  ]);
  assert.deepEqual(writeBatches(check, [], count), []);
});
