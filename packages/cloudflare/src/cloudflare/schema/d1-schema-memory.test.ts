import { test } from "node:test";
import assert from "node:assert/strict";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import type { CloudflareWorldsSdkOptions } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { backfillInference } from "@/cloudflare/inference/backfill-inference.ts";

const WORLD = "world-a";
const SETUP_READ = /FROM worlds_data_plane_setup/;

async function withD1(run: (d1: TestD1) => Promise<void>): Promise<void> {
  const d1 = await createTestD1();
  try {
    await run(d1);
  } finally {
    await d1.dispose();
  }
}

/** Trips is a new wrapper around a binding, as worlds-api makes per request, that lists calls to D1. */
interface Trips {
  database: D1DatabaseLike;
  calls: string[];
}

/** tripsTo wraps `target`; `guard` runs first in each batch, as a guarded write's check does. */
function tripsTo(target: D1DatabaseLike, guard?: string): Trips {
  const calls: string[] = [];
  const real = new WeakMap<object, D1PreparedStatementLike>();
  const wrap = (sql: string, inner: D1PreparedStatementLike) => {
    const logged = <T>(run: () => Promise<T>) => {
      calls.push(sql);
      return run();
    };
    const statement: D1PreparedStatementLike = {
      bind: (...values) => wrap(sql, inner.bind(...values)),
      all: <T>() => logged(() => inner.all<T>()),
      first: <T>() => logged(() => inner.first<T>()),
      run: () => logged(() => inner.run()),
    };
    real.set(statement, inner);
    return statement;
  };
  return {
    calls,
    database: {
      prepare: (sql) => wrap(sql, target.prepare(sql)),
      batch: (statements) => {
        calls.push("batch");
        return target.batch([
          ...(guard ? [target.prepare(guard)] : []),
          ...statements.map((statement) => real.get(statement)!),
        ]);
      },
      exec: (sql) => target.exec(sql),
    },
  };
}

/** write opens an SDK as one request does, imports facts, and returns the calls of each part. */
async function write(
  trips: Trips,
  options: Partial<CloudflareWorldsSdkOptions> = {},
  facts = 1,
): Promise<{ setup: string[]; all: string[] }> {
  const sdk = await createCloudflareWorldsSdk({
    database: trips.database,
    worldId: WORLD,
    ...options,
  });
  const setup = [...trips.calls];
  const data = Array.from(
    { length: facts },
    (_, i) => `<urn:s${i}> <urn:p> "${i}" .`,
  ).join("\n");
  await sdk.import({
    source: { kind: "serialized", data, contentType: "application/n-quads" },
  });
  return { setup, all: trips.calls };
}

async function countQuads({ connection }: TestD1): Promise<number> {
  const { rows } = await connection.execute<{ n: number }>({
    sql: "SELECT COUNT(*) AS n FROM quads",
  });
  return rows[0]!.n;
}

test("setup costs one call in a new isolate and none after it", async () => {
  await withD1(async ({ database }) => {
    await write(tripsTo(database));

    const isolate = { databaseKey: {} };
    const cold = await write(tripsTo(database), isolate);
    assert.strictEqual(cold.setup.length, 1);
    assert.match(cold.setup[0]!, SETUP_READ);

    const warm = await write(tripsTo(database), isolate);
    assert.deepStrictEqual(warm.setup, []);

    const guarded = await write(tripsTo(database, "SELECT 1"), isolate, 2);
    assert.deepStrictEqual(guarded.setup, []);
    assert.ok(guarded.all.includes("batch"));

    const batches = await write(
      tripsTo(database),
      { ...isolate, maxWriteBatchSize: 2 },
      60,
    );
    assert.deepStrictEqual(batches.setup, []);
    assert.ok(batches.all.filter((call) => call === "batch").length > 1);
    assert.ok(!batches.all.some((call) => SETUP_READ.test(call)));
  });
});

test("without a databaseKey, the binding itself is remembered", async () => {
  await withD1(async ({ database }) => {
    const trips = tripsTo(database);
    await write(trips);
    trips.calls.length = 0;
    assert.deepStrictEqual((await write(trips)).setup, []);
    assert.strictEqual((await write(tripsTo(database))).setup.length, 1);
  });
});

test("one database set up says nothing about another", async () => {
  await withD1(async (first) => {
    await withD1(async (second) => {
      await write({ database: first.database, calls: [] });
      await write({ database: second.database, calls: [] });
      assert.strictEqual(await countQuads(second), 1);
    });
  });
});

test("what is remembered depends on the options that change the schema", async () => {
  await withD1(async ({ database, connection }) => {
    const isolate = { databaseKey: {} };
    await write(tripsTo(database), isolate);
    const other = { ...isolate, provenance: { enabled: true } };
    assert.ok((await write(tripsTo(database), other)).setup.length > 1);
    const seen = await write(tripsTo(database), other, 2);
    assert.deepStrictEqual(seen.setup, []);
    const { rows } = await connection.execute({
      sql: "SELECT type FROM provenance",
    });
    assert.ok(rows.length > 0);
  });
});

test("a database emptied behind a remembered binding is set up again", async () => {
  await withD1(async (d1) => {
    const isolate = { databaseKey: {} };
    await write(tripsTo(d1.database), isolate);
    for (const table of [
      "worlds_data_plane_setup",
      "worlds_data_plane_schema",
      "world_versions",
      "chunks_fts",
      "chunks",
      "quads",
    ]) {
      await d1.connection.execute({ sql: `DROP TABLE ${table}` });
    }
    const again = await write(tripsTo(d1.database), isolate);
    assert.deepStrictEqual(again.setup, []);
    assert.strictEqual(await countQuads(d1), 1);
    assert.deepStrictEqual(
      (await write(tripsTo(d1.database), isolate)).setup,
      [],
    );
  });
});

test("a failed setup is not remembered", async () => {
  await withD1(async ({ database }) => {
    const isolate = { databaseKey: {} };
    const broken: D1DatabaseLike = {
      ...tripsTo(database).database,
      prepare: () => {
        throw new Error("connection lost");
      },
    };
    await assert.rejects(
      write({ database: broken, calls: [] }, isolate),
      /connection lost/,
    );
    assert.ok((await write(tripsTo(database), isolate)).setup.length > 1);
  });
});

test("a statement that fails for another reason runs once", async () => {
  await withD1(async ({ database }) => {
    const isolate = { databaseKey: {} };
    await write(tripsTo(database), isolate);
    const trips = tripsTo(database, "SELECT json('{')");
    await assert.rejects(write(trips, isolate, 2), /malformed JSON/);
    assert.ok(!trips.calls.some((call) => SETUP_READ.test(call)));
  });
});

test("backfillInference on a database set up for inference costs one setup call", async () => {
  await withD1(async ({ database }) => {
    await write(tripsTo(database), { inference: { enabled: true } });
    const trips = tripsTo(database);
    await backfillInference({ database: trips.database, worldId: WORLD });
    assert.match(trips.calls[0]!, SETUP_READ);
    assert.ok(!trips.calls.slice(1).some((call) => SETUP_READ.test(call)));
    assert.ok(!trips.calls.some((call) => call.startsWith("CREATE")));
  });
});
