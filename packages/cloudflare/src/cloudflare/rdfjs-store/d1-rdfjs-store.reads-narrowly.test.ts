import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { openD1Database } from "@/cloudflare/schema/d1-schema-memory.ts";
import {
  D1_WORLD_INDEXES,
  MAX_ROWS_TO_INDEX,
} from "@/cloudflare/schema/d1-world-indexes.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { D1RdfjsStore } from "./mod.ts";

/** CountedDatabase counts the statements sent to a database. */
class CountedDatabase implements D1DatabaseLike {
  public statements = 0;

  public constructor(private readonly database: D1DatabaseLike) {}

  public prepare(sql: string) {
    this.statements++;
    return this.database.prepare(sql);
  }

  public batch(statements: Parameters<D1DatabaseLike["batch"]>[0]) {
    return this.database.batch(statements);
  }

  public exec(sql: string) {
    return this.database.exec(sql);
  }
}

/** withDatabase gives a new database, and keeps the warning about indexes quiet. */
async function withDatabase(
  run: (database: CountedDatabase) => Promise<void>,
): Promise<void> {
  const warn = mock.method(console, "warn", () => {});
  const d1 = await createTestD1();
  try {
    await run(new CountedDatabase(d1.database));
  } finally {
    warn.mock.restore();
    await d1.dispose();
  }
}

/** openStore opens a store as an isolate that has not seen the database. */
async function openStore(
  database: D1DatabaseLike,
  worldId?: string,
): Promise<D1RdfjsStore> {
  const schemaBuilder = new D1SchemaBuilder(32, { worldId });
  const connection = await openD1Database({
    database,
    databaseKey: {},
    schemaBuilder,
    requireDerivedColumn: false,
  });
  return new D1RdfjsStore({ connection, schemaBuilder, worldId });
}

const run = (database: D1DatabaseLike, sql: string) =>
  database.prepare(sql).all();

/** addQuads stores quads of the default graph, for no world or for "w1". */
const addQuads = (database: D1DatabaseLike, count: number, worldId?: "w1") =>
  run(
    database,
    `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < ${count})
     INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type${worldId ? ", world_id" : ""})
     SELECT 'id' || i, 'urn:s' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', '', 'DefaultGraph'${worldId ? `, '${worldId}'` : ""} FROM c`,
  );

const nameOf = (sql: string) => /EXISTS (\w+)/.exec(sql)![1];

test("readsNarrowly is true with the world indexes, and asks the database nothing", async () => {
  await withDatabase(async (database) => {
    const store = await openStore(database, "w1");
    const before = database.statements;
    assert.strictEqual(await store.readsNarrowly(), true);
    assert.strictEqual(database.statements, before);
  });
});

test("readsNarrowly is false while any one of the indexes is missing", async () => {
  await withDatabase(async (database) => {
    await openStore(database, "w1");
    await addQuads(database, MAX_ROWS_TO_INDEX + 1, "w1");
    for (const sql of D1_WORLD_INDEXES) {
      await run(database, `DROP INDEX ${nameOf(sql)}`);
      const without = await openStore(database, "w1");
      assert.strictEqual(await without.readsNarrowly(), false, sql);
      await run(database, sql);
    }
    const store = await openStore(database, "w1");
    assert.strictEqual(await store.readsNarrowly(), true);
  });
});

test("readsNarrowly is false when an index has other columns", async () => {
  await withDatabase(async (database) => {
    await openStore(database, "w1");
    const name = nameOf(D1_WORLD_INDEXES[0]);
    await run(database, `DROP INDEX ${name}`);
    await run(database, `CREATE INDEX ${name} ON quads(world_id, o, quad_id)`);
    const store = await openStore(database, "w1");
    assert.strictEqual(await store.readsNarrowly(), false);
  });
});

test("readsNarrowly waits for ensureSchema, also when that fails", async () => {
  await withDatabase(async (database) => {
    const connection = new D1ConnectionDriver(database, { worldId: "w1" });
    const store = new D1RdfjsStore({ connection, worldId: "w1" });
    assert.strictEqual(await store.readsNarrowly(), false, "nothing set up");
    assert.strictEqual(database.statements, 0);
    const setup = store.ensureSchema();
    assert.strictEqual(await store.readsNarrowly(), true, "asked during setup");
    await setup;
  });
  await withDatabase(async (database) => {
    await run(database, "CREATE TABLE quads (other TEXT)");
    const connection = new D1ConnectionDriver(database, { worldId: "w1" });
    const store = new D1RdfjsStore({ connection, worldId: "w1" });
    const setup = assert.rejects(store.ensureSchema());
    assert.strictEqual(await store.readsNarrowly(), false);
    await setup;
  });
});

test("readsNarrowly is false in a database of its own, where a match by graph costs more than all quads", async () => {
  await withDatabase(async (database) => {
    const store = await openStore(database);
    assert.strictEqual(await store.readsNarrowly(), false);

    await addQuads(database, 4000);
    const rowsRead = async (
      graph: ReturnType<typeof DataFactory.defaultGraph> | null,
    ) => {
      const connection = new BilledConnection(database);
      const quads = await new D1RdfjsStore({ connection }).getQuads(
        null,
        null,
        null,
        graph,
      );
      assert.strictEqual(quads.length, 4000);
      return connection.rowsRead;
    };
    const all = await rowsRead(null);
    const byGraph = await rowsRead(DataFactory.defaultGraph());
    // When this fails, small matches got cheaper: measure EXISTS there again.
    assert.ok(byGraph > 2 * all, `${byGraph} rows by graph, ${all} for all`);
  });
});
