import { test } from "node:test";
import assert from "node:assert/strict";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";

const FACTS = 20;
const REBUILD = /'rebuild'/;

/** open opens the world as one isolate does; `isolate` stands for its memory. */
function open(database: D1DatabaseLike, isolate: object = {}) {
  return createCloudflareWorldsSdk({
    database,
    databaseKey: isolate,
    worldId: "world-a",
  });
}

/** withFacts runs `run` on a database that holds one world of 20 facts. */
async function withFacts(
  run: (d1: TestD1, sql: (sql: string) => Promise<unknown[]>) => Promise<void>,
): Promise<void> {
  const d1 = await createTestD1();
  try {
    const data = Array.from(
      { length: FACTS },
      (_, i) => `<urn:s${i}> <urn:p> "quokka ${i}" .`,
    ).join("\n");
    const sdk = await open(d1.database);
    await sdk.import({
      source: { kind: "serialized", data, contentType: "application/n-quads" },
    });
    await run(d1, async (sql) => (await d1.connection.execute({ sql })).rows);
  } finally {
    await d1.dispose();
  }
}

async function hits(sdk: Awaited<ReturnType<typeof open>>): Promise<number> {
  return (await sdk.search({ query: "quokka" })).results?.length ?? 0;
}

/** logged wraps a binding: it lists the SQL prepared and can fail matching SQL. */
function logged(database: D1DatabaseLike, fail?: RegExp) {
  const log: string[] = [];
  const wrapped: D1DatabaseLike = {
    prepare(sql) {
      log.push(sql);
      if (fail?.test(sql)) throw new Error("statement timed out");
      return database.prepare(sql);
    },
    batch: (statements) => database.batch(statements),
    exec: (sql) => database.exec(sql),
  };
  return { database: wrapped, log };
}

for (const warm of [false, true]) {
  const where = warm ? "a warm isolate" : "a cold isolate";

  test(`${where} fills a search index that was dropped`, async () => {
    await withFacts(async ({ database }, sql) => {
      const isolate = {};
      const before = await open(database, isolate);
      await sql("DROP TABLE chunks_fts");
      const sdk = warm ? before : await open(database);
      assert.strictEqual(await hits(sdk), FACTS);
      await sdk.reindex();
      assert.strictEqual(await hits(sdk), FACTS);
      const next = logged(database);
      await open(next.database);
      assert.strictEqual(next.log.length, 1);
    });
  });

  for (const table of ["quads", "chunks"]) {
    test(`${where} refuses a database that lost ${table}`, async () => {
      await withFacts(async ({ database }, sql) => {
        const isolate = {};
        const before = await open(database, isolate);
        await sql(`DROP TABLE ${table}`);
        const use = async () => {
          const sdk = warm ? before : await open(database);
          await sdk.sparql({ query: "SELECT * { ?s ?p ?o }" });
          await hits(sdk);
        };
        // Twice: the first refusal must not leave a record or a table behind.
        for (let i = 0; i < 2; i++) {
          await assert.rejects(use(), new RegExp(`lost its ${table} table`));
        }
        assert.deepStrictEqual(
          await sql(`SELECT name FROM sqlite_master WHERE name = '${table}'`),
          [],
        );
      });
    });
  }
}

test("lost quads are noticed without a version row or chunks", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE quads");
    await sql("DROP TABLE chunks");
    await sql("DROP TABLE worlds_data_plane_schema");
    await assert.rejects(open(database), /lost its quads table/);
  });
});

test("a finished setup is enough to notice that quads are lost", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DELETE FROM chunks");
    await sql("DELETE FROM world_versions");
    await sql("DROP TABLE quads");
    await assert.rejects(open(database), /lost its quads table/);
  });
});

test("a rebuild that stopped is done by a later open, not by every open", async () => {
  await withFacts(async ({ database }, sql) => {
    const warm = await open(database);
    await sql("DROP TABLE chunks_fts");
    const broken = logged(database, REBUILD);
    await assert.rejects(open(broken.database), /timed out/);

    const soon = logged(database);
    await assert.rejects(open(soon.database), /search index is being rebuilt/);
    assert.ok(!soon.log.some((statement) => REBUILD.test(statement)));
    await assert.rejects(hits(warm), /search index is being rebuilt/);

    await sql(
      "UPDATE worlds_data_plane_setup SET completed_at = datetime('now', '-1 hour')",
    );
    assert.strictEqual(await hits(await open(database)), FACTS);
  });
});

test("a dropped trigger does not leave later facts out of search", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TRIGGER chunks_ai");
    await sql(
      "INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value, world_id) SELECT quad_id || 'x', subject, predicate, graph, value, fts_value, world_id FROM chunks WHERE chunk_id = 1",
    );
    await open(database);
    assert.deepStrictEqual(
      await sql("SELECT COUNT(*) AS n FROM chunks_fts_docsize"),
      [{ n: FACTS + 1 }],
    );
  });
});

test("isolates that open at once leave one filled index", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE chunks_fts");
    const opened = await Promise.allSettled(
      Array.from({ length: 5 }, () => open(database)),
    );
    for (const result of opened) {
      if (result.status === "rejected") {
        assert.match(String(result.reason), /search index is being rebuilt/);
      }
    }
    assert.ok(opened.some(({ status }) => status === "fulfilled"));
    assert.strictEqual(await hits(await open(database)), FACTS);
  });
});

test("a healthy database that runs setup is not rebuilt", async () => {
  await withFacts(async ({ database }, sql) => {
    await sql("DROP TABLE worlds_data_plane_setup");
    const { database: next, log } = logged(database);
    await open(next);
    assert.ok(!log.some((statement) => REBUILD.test(statement)));
  });
});
