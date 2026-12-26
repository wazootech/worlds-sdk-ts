import assert from "node:assert/strict";
import test from "node:test";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "./d1-test-substrate.ts";
import { retryDroppedConnections } from "./retry-dropped-connections.ts";

/** failing is a database of which every request fails `times` times. */
function failing(times: number, message: string) {
  const sent = { count: 0 };
  const send = () => {
    sent.count++;
    return sent.count > times
      ? Promise.resolve({ results: [], success: true })
      : Promise.reject(new TypeError(message));
  };
  const statement = {
    bind: () => statement,
    all: send,
    first: send,
    run: send,
  };
  const database = {
    prepare: () => statement,
    batch: send,
    exec: send,
  } as unknown as D1DatabaseLike;
  return { database, sent };
}

const DROPPED = "ECONNRESET: The socket connection was closed unexpectedly.";
const requests: Record<string, (d1: D1DatabaseLike) => Promise<unknown>> = {
  all: (d1) => d1.prepare("SELECT ?").bind(1).all(),
  first: (d1) => d1.prepare("SELECT 1").first(),
  run: (d1) => d1.prepare("SELECT 1").run(),
  batch: (d1) => d1.batch([d1.prepare("SELECT 1")]),
  exec: (d1) => d1.exec("SELECT 1"),
};

for (const [name, request] of Object.entries(requests)) {
  test(`${name} is sent again after a dropped connection, up to 5 times`, async () => {
    const waits: number[] = [];
    const wait = (ms: number) => Promise.resolve(void waits.push(ms));
    const lucky = failing(4, DROPPED);
    await request(retryDroppedConnections(lucky.database, wait));
    assert.equal(lucky.sent.count, 5);
    for (const [index, longest] of [50, 100, 200, 400].entries()) {
      const ms = waits[index]!;
      assert.ok(ms >= longest / 2 && ms <= longest, `${ms} of ${longest} ms`);
    }

    const unlucky = failing(9, DROPPED);
    const last = request(retryDroppedConnections(unlucky.database, wait));
    await assert.rejects(last, /ECONNRESET/);
    assert.equal(unlucky.sent.count, 5);
  });

  test(`${name} is not sent again after an error of the database`, async () => {
    const { database, sent } = failing(9, "D1_ERROR: no such table: quads");
    await assert.rejects(
      request(retryDroppedConnections(database)),
      /D1_ERROR/,
    );
    assert.equal(sent.count, 1);
  });
}

test("it waits before it sends a request again", async () => {
  const { database } = failing(1, DROPPED);
  const start = performance.now();
  await requests.all!(retryDroppedConnections(database));
  // A timer may fire a little early.
  assert.ok(performance.now() - start >= 20);
});

test("a batch of wrapped statements reaches the real database", async () => {
  const d1 = await createTestD1();
  try {
    const { database } = d1;
    await database.exec("CREATE TABLE t (n INTEGER)");
    const insert = database.prepare("INSERT INTO t VALUES (?)");
    await database.batch([insert.bind(1), insert.bind(2)]);
    const sum = database.prepare("SELECT SUM(n) AS sum FROM t");
    assert.deepEqual(await sum.first(), { sum: 3 });
  } finally {
    await d1.dispose();
  }
});
