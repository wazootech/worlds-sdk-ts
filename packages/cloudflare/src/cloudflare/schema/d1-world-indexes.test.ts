import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { applyD1Schema } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-lifecycle.ts";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";
import { openD1Database } from "./d1-schema-memory.ts";
import {
  D1_WORLD_INDEXES,
  MAX_BYTES_TO_INDEX,
  MAX_ROWS_TO_INDEX,
} from "./d1-world-indexes.ts";

const NAMES = [
  "idx_quads_world_graph",
  "idx_quads_world_object",
  "idx_quads_world_predicate",
  "idx_quads_world_subject",
];

/** withD1 also collects what is logged as a warning. */
async function withD1(
  run: (d1: TestD1, warnings: string[]) => Promise<void>,
): Promise<void> {
  const warnings: string[] = [];
  const warn = mock.method(console, "warn", (text: string) => {
    warnings.push(text);
  });
  const d1 = await createTestD1();
  try {
    await run(d1, warnings);
  } finally {
    warn.mock.restore();
    await d1.dispose();
  }
}

/** open opens the database as an isolate that has not seen it. */
const open = ({ database }: TestD1, worldId: string | undefined = "w1") =>
  openD1Database({
    database,
    databaseKey: {},
    schemaBuilder: new D1SchemaBuilder(32, { worldId }),
    requireDerivedColumn: false,
  });

async function worldIndexes({ connection }: TestD1): Promise<string[]> {
  const { rows } = await connection.execute<{ name: string }>({
    sql: "SELECT name FROM sqlite_master WHERE name LIKE 'idx_quads_world%' ORDER BY name",
  });
  return rows.map(({ name }) => name);
}

/** existing makes a database as versions before the world indexes left it. */
async function existing(d1: TestD1, quads: number): Promise<void> {
  await open(d1);
  for (const name of NAMES) {
    await d1.connection.execute({ sql: `DROP INDEX ${name}` });
  }
  await d1.connection.execute({
    sql: `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${quads})
      INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type, world_id)
      SELECT 'id' || i, 'urn:s' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', '', 'DefaultGraph', 'w1' FROM c`,
  });
}

test("a new shared database has the world indexes, and no other has them", async () => {
  await withD1(async (d1, warnings) => {
    assert.strictEqual((await open(d1)).worldIndexed, true);
    assert.deepStrictEqual(await worldIndexes(d1), NAMES);
    assert.deepStrictEqual(warnings, []);
  });
  await withD1(async (d1) => {
    await openD1Database({
      database: d1.database,
      schemaBuilder: new D1SchemaBuilder(32),
      requireDerivedColumn: false,
    });
    assert.deepStrictEqual(await worldIndexes(d1), []);
  });
});

test("a small existing database gets them when it is opened", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, MAX_ROWS_TO_INDEX);
    assert.strictEqual((await open(d1)).worldIndexed, true);
    assert.deepStrictEqual(await worldIndexes(d1), NAMES);
    assert.deepStrictEqual(warnings, []);
  }));

test("a large one opens without them, says so, and uses them once built", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, MAX_ROWS_TO_INDEX + 1);
    const key = {};
    const options = {
      database: d1.database,
      databaseKey: key,
      schemaBuilder: new D1SchemaBuilder(32, { worldId: "w1" }),
      requireDerivedColumn: false,
    };
    assert.strictEqual((await openD1Database(options)).worldIndexed, false);
    // The same isolate remembers, and does not say it for each request.
    assert.strictEqual((await openD1Database(options)).worldIndexed, false);
    assert.strictEqual(warnings.length, 1);
    for (const sql of D1_WORLD_INDEXES) assert.ok(warnings[0]!.includes(sql));
    assert.deepStrictEqual(await worldIndexes(d1), []);

    // Built by hand, one after the other.
    for (const sql of D1_WORLD_INDEXES) {
      assert.strictEqual((await open(d1)).worldIndexed, false);
      await d1.connection.execute({ sql });
    }
    assert.strictEqual((await open(d1)).worldIndexed, true);
    assert.ok(!warnings.at(-1)!.includes(D1_WORLD_INDEXES[0]!));
  }));

/** ofSize is the database, saying that it has as many bytes. */
const ofSize = ({ database }: TestD1, size_after: number): D1DatabaseLike => ({
  prepare(sql) {
    const statement = database.prepare(sql);
    return {
      bind: (...values) => statement.bind(...values),
      first: () => statement.first(),
      run: () => statement.run(),
      all: async <T>() => ({
        ...(await statement.all<T>()),
        meta: { size_after },
      }),
    };
  },
  batch: (statements) => database.batch(statements),
  exec: (sql) => database.exec(sql),
});

test("one with few quads and many bytes is large too", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, 10);
    const sized = (bytes: number) => ({ ...d1, database: ofSize(d1, bytes) });
    const large = await open(sized(MAX_BYTES_TO_INDEX + 1));
    assert.strictEqual(large.worldIndexed, false);
    assert.deepStrictEqual(await worldIndexes(d1), []);
    assert.strictEqual(warnings.length, 1);
    const small = await open(sized(MAX_BYTES_TO_INDEX));
    assert.strictEqual(small.worldIndexed, true);
  }));

test("an index with the right name and other columns does not count", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, 10);
    const wrong = "CREATE INDEX idx_quads_world_object ON quads(world_id, o)";
    await d1.connection.execute({ sql: wrong });
    assert.strictEqual((await open(d1)).worldIndexed, false);
    assert.match(
      warnings[0]!,
      /not defined exactly like this, so drop it first/,
    );
    assert.ok(warnings[0]!.includes(D1_WORLD_INDEXES[0]!));
    assert.ok(!warnings[0]!.includes(D1_WORLD_INDEXES[1]!));

    await d1.connection.execute({ sql: "DROP INDEX idx_quads_world_object" });
    // Written by hand, with other spaces and letter case.
    await d1.connection.execute({
      sql: "create index idx_quads_world_object on quads (world_id,o,p,\n quad_id)",
    });
    assert.strictEqual((await open(d1)).worldIndexed, true);
    assert.strictEqual(warnings.length, 1);
  }));

test("setup that stopped halfway does not build them on a large table", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, MAX_ROWS_TO_INDEX + 1);
    await d1.connection.execute({ sql: "DROP TABLE worlds_data_plane_setup" });
    assert.strictEqual((await open(d1)).worldIndexed, false);
    assert.deepStrictEqual(await worldIndexes(d1), []);
    assert.strictEqual(warnings.length, 1);
    // And says nothing if they are there.
    for (const sql of D1_WORLD_INDEXES) await d1.connection.execute({ sql });
    await d1.connection.execute({ sql: "DROP TABLE worlds_data_plane_setup" });
    assert.strictEqual((await open(d1)).worldIndexed, true);
    assert.strictEqual(warnings.length, 1);
  }));

test("a build that fails does not keep the database from opening", () =>
  withD1(async (d1, warnings) => {
    await existing(d1, 10);
    class FailingConnection extends D1ConnectionDriver {
      public override execute<Row>(statement: D1Statement) {
        if (/CREATE INDEX .*world_graph/.test(statement.sql)) {
          return Promise.reject(new Error("D1_ERROR: over the daily limit"));
        }
        return super.execute<Row>(statement);
      }
    }
    const connection = new FailingConnection(d1.database, { worldId: "w1" });
    const ready = await applyD1Schema(
      connection,
      new D1SchemaBuilder(32, { worldId: "w1" }),
      { worldId: "w1", requireDerivedColumn: false },
    );
    assert.strictEqual(ready, true);
    assert.strictEqual(connection.worldIndexed, false);
    assert.match(warnings[0]!, /over the daily limit/);
  }));
