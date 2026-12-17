import assert from "node:assert/strict";
import { test } from "node:test";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { InferenceSizeGuardError } from "@/cloudflare/inference/inference-limits.ts";
import {
  dataRows,
  openWorld,
  withD1,
} from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { ConcurrentWriteError } from "./retry-on-conflict.ts";

const CHAIN = `ex:next a <http://www.w3.org/2002/07/owl#TransitiveProperty> . ${Array.from(
  { length: 30 },
  (_, i) => `ex:c${i} ex:next ex:c${i + 1} .`,
).join(" ")}`;

/** importMeeting imports CHAIN while another write lands before its first `conflicts` batches. */
async function importMeeting(d1: TestD1, conflicts: number, maxWork: number) {
  const other = await openWorld(d1, { inference: { enabled: true } });
  let sent = 0;
  const database: D1DatabaseLike = {
    prepare: (sql) => d1.database.prepare(sql),
    exec: (sql) => d1.database.exec(sql),
    batch: async (statements) => {
      if (sent++ < conflicts) await other.importTurtle(`ex:o ex:n ${sent} .`);
      return await d1.database.batch(statements);
    },
  };
  const inference = { enabled: true, maxWork };
  const world = await openWorld({ ...d1, database }, { inference });
  const error = await world.importTurtle(CHAIN).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  const stored = (await dataRows(d1)).includes("c0 next c1");
  return { error, sent, stored };
}

/** CLOSE is little more than one attempt takes. */
const CLOSE = 50_000;

test("a commit close to the limit of work is not planned 8 times", () =>
  withD1(async (d1) => {
    const { error, sent, stored } = await importMeeting(d1, Infinity, CLOSE);
    assert.ok(error instanceof ConcurrentWriteError);
    assert.match(error.message, /Nothing was written\. Try again\./);
    assert.ok(sent >= 2 && sent <= 4, `${sent} attempts`);
    assert.equal(stored, false);
  }));

test("a commit close to the limit of work can be planned again", () =>
  withD1(async (d1) => {
    const { error, sent, stored } = await importMeeting(d1, 1, CLOSE);
    assert.deepEqual([error, sent, stored], [undefined, 2, true]);
  }));

test("a commit over the limit of work fails on its first attempt", () =>
  withD1(async (d1) => {
    const { error, sent } = await importMeeting(d1, Infinity, 20_000);
    assert.ok(error instanceof InferenceSizeGuardError);
    assert.deepEqual([error.limit, sent], ["maxWork", 0]);
  }));
