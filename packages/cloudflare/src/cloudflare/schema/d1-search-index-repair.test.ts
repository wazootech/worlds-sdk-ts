import { test } from "node:test";
import assert from "node:assert/strict";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";

const FACTS = 20;
const REBUILD = /'rebuild'/;
const REPAIRING = /search index is being rebuilt/;

type Sql = (sql: string) => Promise<Record<string, unknown>[]>;

/** open opens the world as a new isolate does. */
function open(database: D1DatabaseLike) {
  return createCloudflareWorldsSdk({
    database,
    databaseKey: {},
    worldId: "world-a",
  });
}
type Sdk = Awaited<ReturnType<typeof open>>;

function add(sdk: Sdk, name: string, count = 1) {
  const data = Array.from(
    { length: count },
    (_, i) => `<urn:${name}${i}> <urn:p> "quokka ${i}" .`,
  ).join("\n");
  return sdk.import({
    source: { kind: "serialized", data, contentType: "application/n-quads" },
  });
}

/** withFacts runs `run` on a database that holds one world of 20 facts. */
async function withFacts(
  run: (d1: TestD1, sql: Sql) => Promise<void>,
): Promise<void> {
  const d1 = await createTestD1();
  try {
    await add(await open(d1.database), "s", FACTS);
    await run(d1, async (sql) => (await d1.connection.execute({ sql })).rows);
  } finally {
    await d1.dispose();
  }
}

async function hits(sdk: Sdk): Promise<number> {
  return (await sdk.search({ query: "quokka" })).results?.length ?? 0;
}

async function facts(sdk: Sdk): Promise<number> {
  const query = "SELECT ?s { ?s <urn:p> ?o }";
  const answer = JSON.stringify(await sdk.sparql({ query }));
  return new Set(answer.match(/urn:s\d+/g)).size;
}

/**
 * broken wraps a binding and counts the rebuilds. With "fails" D1 does none of
 * a rebuild. With "reply lost" D1 does it, but the caller sees an error.
 */
function broken(target: D1DatabaseLike, how: "fails" | "reply lost" | "never") {
  const rebuilds = new Map<object, D1PreparedStatementLike>();
  const counter = { rebuilds: 0 };
  const attempt = async <T>(run: () => Promise<T>): Promise<T> => {
    counter.rebuilds++;
    if (how === "fails") throw new Error("statement timed out");
    const result = await run();
    if (how === "reply lost") throw new Error("connection lost");
    return result;
  };
  const database: D1DatabaseLike = {
    prepare(sql) {
      const real = target.prepare(sql);
      if (!REBUILD.test(sql)) return real;
      const fake: D1PreparedStatementLike = {
        bind: (...values) => real.bind(...values),
        all: <T>() => attempt(() => real.all<T>()),
        first: <T>() => attempt(() => real.first<T>()),
        run: () => attempt(() => real.run()),
      };
      rebuilds.set(fake, real);
      return fake;
    },
    batch(statements) {
      const real = statements.map((one) => rebuilds.get(one) ?? one);
      const run = () => target.batch(real);
      return statements.some((one) => rebuilds.has(one)) ? attempt(run) : run();
    },
    exec: (sql) => target.exec(sql),
  };
  return { database, counter };
}

/** pass moves the last attempt into the past. */
const pass = (sql: Sql, seconds: number) =>
  sql(
    `UPDATE worlds_data_plane_setup SET completed_at = datetime(completed_at, '-${seconds} seconds') WHERE variant = 'search-index-rebuild'`,
  );

test("a rebuild whose reply was lost counts as finished", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE chunks_fts");
    const lost = broken(database, "reply lost");
    assert.strictEqual(await hits(await open(lost.database)), FACTS);
    const next = broken(database, "never");
    assert.strictEqual(await hits(await open(next.database)), FACTS);
    assert.deepStrictEqual(
      [lost.counter.rebuilds, next.counter.rebuilds],
      [1, 0],
    );
  });
});

test("facts stay readable while search can't be repaired", async () => {
  await withFacts(async ({ database }, sql) => {
    const warm = await open(database);
    await sql("DROP TABLE chunks_fts");
    const failing = await open(broken(database, "fails").database);
    const cold = await open(database);
    for (const sdk of [failing, cold, warm]) {
      assert.strictEqual(await facts(sdk), FACTS);
      await assert.rejects(hits(sdk), REPAIRING);
      // Refused whole: a fact that search can't find would stay unnoticed.
      await assert.rejects(add(sdk, "new"), REPAIRING);
      assert.strictEqual(await facts(sdk), FACTS);
    }
    // The same SDKs find everything as soon as the next try works.
    await pass(sql, 61);
    for (const sdk of [cold, failing, warm]) {
      assert.strictEqual(await hits(sdk), FACTS);
    }
    await add(cold, "new");
    assert.strictEqual(await hits(warm), FACTS + 1);
  });
});

test("one isolate tries again after a minute, then after longer pauses", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE chunks_fts");
    const { database: failing, counter } = broken(database, "fails");
    const openTen = () =>
      Promise.all(Array.from({ length: 10 }, () => open(failing)));
    await openTen();
    assert.strictEqual(counter.rebuilds, 1);
    for (const [index, minutes] of [1, 2, 4, 8, 10, 10].entries()) {
      await pass(sql, minutes * 60 - 20);
      await openTen();
      assert.strictEqual(counter.rebuilds, index + 1, `before ${minutes} min`);
      await pass(sql, 21);
      await openTen();
      assert.strictEqual(counter.rebuilds, index + 2, `after ${minutes} min`);
    }
  });
});

test("another setup step that fails doesn't delay the repair", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE chunks_fts");
    await sql("DROP TABLE worlds_data_plane_setup");
    const failing: D1DatabaseLike = {
      prepare(text) {
        if (/^CREATE INDEX.*idx_chunks_quad_id/.test(text))
          throw new Error("timed out");
        return database.prepare(text);
      },
      batch: (statements) => database.batch(statements),
      exec: (text) => database.exec(text),
    };
    await assert.rejects(open(failing), /timed out/);
    assert.strictEqual(await hits(await open(database)), FACTS);
  });
});

test("facts stay readable when D1 refuses every write", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE chunks_fts");
    const readOnly: D1DatabaseLike = {
      prepare(text) {
        if (/^\s*(INSERT|UPDATE|DELETE|CREATE|DROP)/.test(text)) {
          throw new Error("daily write limit");
        }
        return database.prepare(text);
      },
      batch: () => Promise.reject(new Error("daily write limit")),
      exec: (text) => database.exec(text),
    };
    const sdk = await open(readOnly);
    assert.strictEqual(await facts(sdk), FACTS);
    await assert.rejects(hits(sdk), REPAIRING);
  });
});

test("an empty index that 0.16.9 created is noticed and filled", async () => {
  await withFacts(async ({ database }, sql) => {
    // After a rollback, 0.16.9 creates what is missing and doesn't fill it.
    await sql("DROP TABLE chunks_fts");
    await sql(new D1SchemaBuilder(32).buildD1ChunksFtsTable());
    assert.strictEqual(await hits(await open(database)), FACTS);
  });
});

test("a gap in the index is not forgotten when its repair fails", async () => {
  await withFacts(async ({ database }, sql) => {
    // In the middle, where only a full count finds it, and only setup counts.
    await sql(
      "INSERT INTO chunks_fts(chunks_fts, rowid, fts_value) SELECT 'delete', chunk_id, fts_value FROM chunks WHERE chunk_id = 5",
    );
    await sql("DELETE FROM worlds_data_plane_setup");
    await open(broken(database, "fails").database);
    await assert.rejects(hits(await open(database)), REPAIRING);
    await pass(sql, 61);
    assert.strictEqual(await hits(await open(database)), FACTS);
  });
});

test("an open SDK reports a repair that failed after it opened", async () => {
  await withFacts(async ({ database }, sql) => {
    let calls = 0;
    const counted: D1DatabaseLike = {
      prepare: (text) => (calls++, database.prepare(text)),
      batch: (statements) => database.batch(statements),
      exec: (text) => database.exec(text),
    };
    const warm = await open(counted);
    assert.strictEqual(await hits(warm), FACTS);
    calls = 0;
    await facts(warm);
    const callsBefore = calls;
    // Emptied, not gone, so a search gives no error by itself.
    await sql("INSERT INTO chunks_fts(chunks_fts) VALUES ('delete-all')");
    await open(broken(database, "fails").database);
    await assert.rejects(hits(warm), REPAIRING);
    await assert.rejects(hits(await open(database)), REPAIRING);
    calls = 0;
    assert.strictEqual(await facts(warm), FACTS);
    assert.strictEqual(calls, callsBefore);
    await pass(sql, 61);
    assert.strictEqual(await hits(warm), FACTS);
  });
});

test("a second mark, from 0.16.10, doesn't stop the database from opening", async () => {
  await withFacts(async ({ database }, sql) => {
    const marks = () =>
      sql(
        "SELECT version FROM worlds_data_plane_setup WHERE variant = 'search-index-rebuild'",
      );
    await sql("DROP TABLE chunks_fts");
    const failing = broken(database, "fails").database;
    await open(failing);
    await pass(sql, 61);
    await open(failing);
    assert.deepStrictEqual(await marks(), [{ version: 1 }]);
    await sql(
      "INSERT INTO worlds_data_plane_setup (variant, version) VALUES ('search-index-rebuild', 0)",
    );
    // 0.16.10 also forgets the finished setups, so opening runs all of setup.
    await sql(
      "DELETE FROM worlds_data_plane_setup WHERE variant <> 'search-index-rebuild'",
    );
    assert.strictEqual(await facts(await open(failing)), FACTS);
    await pass(sql, 121);
    assert.strictEqual(await facts(await open(failing)), FACTS);
    assert.deepStrictEqual(await marks(), [{ version: 2 }]);
    await pass(sql, 241);
    assert.strictEqual(await hits(await open(database)), FACTS);
    assert.deepStrictEqual(await marks(), []);
  });
});

test("writes go on without the triggers, and the repair indexes them", async () => {
  await withFacts(async ({ database }, sql) => {
    const warm = await open(database);
    await sql("DROP TRIGGER chunks_ai");
    await sql("DROP TRIGGER chunks_ad");
    await open(broken(database, "fails").database);
    await add(warm, "new");
    await assert.rejects(hits(warm), REPAIRING);
    await pass(sql, 61);
    assert.strictEqual(await hits(warm), FACTS + 1);
  });
});
