import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { applyD1Schema } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-lifecycle.ts";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";
import { checkD1SchemaCompatibility } from "./d1-schema-compatibility.ts";

const WORLD = "world-a";

async function withD1(run: (d1: TestD1) => Promise<void>): Promise<void> {
  const d1 = await createTestD1();
  try {
    await run(d1);
  } finally {
    await d1.dispose();
  }
}

function setUp(
  database: D1DatabaseLike,
  options: { provenance?: boolean; derived?: boolean; worldId?: string } = {
    provenance: true,
  },
): Promise<boolean> {
  const worldId = "worldId" in options ? options.worldId : WORLD;
  return applyD1Schema(
    new D1ConnectionDriver(database, { worldId }),
    new D1SchemaBuilder(32, { worldId, provenance: options.provenance }),
    { worldId, requireDerivedColumn: options.derived ?? false },
  );
}

/** counted wraps a binding: it counts calls, and fails the one numbered `failAt`. */
function counted(database: D1DatabaseLike, failAt = Infinity) {
  const log: string[] = [];
  const wrapped: D1DatabaseLike = {
    prepare(sql) {
      log.push(sql);
      if (log.length === failAt) throw new Error("connection lost");
      return database.prepare(sql);
    },
    batch: (statements) => database.batch(statements),
    exec: (sql) => database.exec(sql),
  };
  return { database: wrapped, log };
}

/** shape reads every object and column, which is what "set up" has to mean. */
async function shape({ connection }: TestD1): Promise<string[]> {
  const { rows } = await connection.execute<{ item: string }>({
    sql:
      "SELECT m.name || '.' || COALESCE(c.name, '') AS item FROM sqlite_master m" +
      " LEFT JOIN pragma_table_info(m.name) c" +
      " WHERE m.name NOT LIKE '\\_cf%' ESCAPE '\\' ORDER BY item",
  });
  return rows.map((row) => row.item);
}

async function freshShape(): Promise<string[]> {
  let items: string[] = [];
  await withD1(async (d1) => {
    await setUp(d1.database);
    items = await shape(d1);
  });
  return items;
}

test("a database already set up costs one read", async () => {
  await withD1(async ({ database }) => {
    await setUp(database);
    const { database: second, log } = counted(database);
    await setUp(second);
    assert.strictEqual(log.length, 1);
    assert.match(log[0]!, /^SELECT/);
  });
});

test("a database at version 4 that lacks later parts gets every one of them", async () => {
  const expected = await freshShape();
  await withD1(async (d1) => {
    // As older releases left it: the version row is there, the later parts are not.
    await setUp(d1.database);
    for (const sql of [
      "DROP TABLE worlds_data_plane_setup",
      "DROP TABLE world_versions",
      "DROP TABLE provenance",
      "DROP INDEX idx_quads_shapes",
      "DROP INDEX idx_chunks_quad_id",
      "ALTER TABLE quads DROP COLUMN o_direction",
      "CREATE TABLE provenance (record_id INTEGER PRIMARY KEY, quad_id TEXT NOT NULL, type TEXT NOT NULL, recorded_at TEXT NOT NULL, writer TEXT, source TEXT, supersedes_quad_id TEXT, world_id TEXT NOT NULL)",
      "INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type, world_id) VALUES ('q', 's', 'NamedNode', 'p', 'o', 'NamedNode', '', 'DefaultGraph', 'world-a')",
    ]) {
      await d1.connection.execute({ sql });
    }
    const { rows } = await d1.connection.execute({
      sql: "SELECT version FROM worlds_data_plane_schema",
    });
    assert.deepStrictEqual(rows, [{ version: 4 }]);

    await setUp(d1.database);
    assert.deepStrictEqual(await shape(d1), expected);
    const kept = await d1.connection.execute({
      sql: "SELECT quad_id, o_direction FROM quads",
    });
    assert.deepStrictEqual(kept.rows, [{ quad_id: "q", o_direction: null }]);
  });
});

test("a setup that stops at any call is finished by the next one", async () => {
  const expected = await freshShape();
  let calls: string[] = [];
  await withD1(async ({ database }) => {
    const { database: whole, log } = counted(database);
    await setUp(whole);
    calls = log;
  });
  assert.ok(calls.length > 20);
  await withD1(async (d1) => {
    for (let failAt = 1; failAt <= calls.length; failAt++) {
      const { rows } = await d1.connection.execute<{ name: string }>({
        sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'chunks\\_fts\\_%' ESCAPE '\\' ORDER BY name DESC",
      });
      for (const { name } of rows) {
        await d1.connection.execute({ sql: `DROP TABLE IF EXISTS ${name}` });
      }
      const { database, log } = counted(d1.database, failAt);
      const stopped = setUp(database);
      // Setup goes on without the world indexes, and the next one adds them.
      if (
        calls[failAt - 1]!.match(
          /^CREATE INDEX.*idx_quads_world|^SELECT sql.*idx_quads_world|^SELECT MAX\(rowid\)/,
        )
      )
        await stopped;
      else await assert.rejects(stopped, /connection lost/);
      assert.ok(log.length >= failAt);
      await setUp(d1.database);
      assert.deepStrictEqual(await shape(d1), expected, `failed at ${failAt}`);
    }
  });
});

test("setups running at once all succeed and leave one complete schema", async () => {
  const expected = await freshShape();
  await withD1(async (d1) => {
    await Promise.all([1, 2, 3, 4].map(() => setUp(d1.database)));
    assert.deepStrictEqual(await shape(d1), expected);
    const { rows } = await d1.connection.execute({
      sql: "SELECT variant, version FROM worlds_data_plane_setup",
    });
    assert.deepStrictEqual(rows, [{ variant: "world+provenance", version: 1 }]);
  });
});

test("the record leaves the check that older releases run as it was", async () => {
  await withD1(async ({ database, connection }) => {
    await setUp(database);
    assert.deepStrictEqual(
      await checkD1SchemaCompatibility(connection, { worldId: WORLD }),
      { compatible: true, issues: [], schemaVersion: 4 },
    );
  });
});

test("a record counts only for the options it was made with", async () => {
  await withD1(async (d1) => {
    await setUp(d1.database, {});
    assert.ok(!(await shape(d1)).includes("provenance.commit_id"));
    await setUp(d1.database);
    assert.ok((await shape(d1)).includes("provenance.commit_id"));

    await d1.connection.execute({
      sql: "ALTER TABLE quads DROP COLUMN derived",
    });
    await setUp(d1.database);
    await assert.rejects(
      setUp(d1.database, { provenance: true, derived: true }),
      /missing column derived/,
    );
    await assert.rejects(
      setUp(d1.database, { worldId: undefined }),
      /no worldId was provided/,
    );
  });
});

test("a record that outlived its tables does not count", async () => {
  const expected = await freshShape();
  await withD1(async (d1) => {
    await setUp(d1.database);
    for (const sql of [
      "DROP TABLE chunks_fts",
      "DROP TRIGGER chunks_ad",
      "DROP INDEX idx_provenance_quad",
      "ALTER TABLE quads DROP COLUMN o_direction",
      "DELETE FROM worlds_data_plane_schema",
    ]) {
      await d1.connection.execute({ sql });
      await setUp(d1.database);
      assert.deepStrictEqual(await shape(d1), expected, sql);
    }
  });
});

test("an unscoped record does not open tables that worlds share", async () => {
  await withD1(async (d1) => {
    await setUp(d1.database, { worldId: undefined });
    for (const table of ["quads", "chunks", "worlds_data_plane_schema"]) {
      await d1.connection.execute({ sql: `DROP TABLE ${table}` });
    }
    await setUp(d1.database, {});
    await assert.rejects(
      setUp(d1.database, { worldId: undefined }),
      /no worldId was provided/,
    );
  });
});

test("a failed look at the record is reported, not taken for a new database", async () => {
  await withD1(async ({ database }) => {
    await setUp(database);
    const { database: broken, log } = counted(database, 1);
    await assert.rejects(setUp(broken), /connection lost/);
    assert.strictEqual(log.length, 1);
  });
});
