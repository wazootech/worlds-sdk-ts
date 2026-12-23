import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";
import { ensureColumn } from "./d1-add-column.ts";
import { rejected } from "../../../test/thrown.ts";

const { namedNode, literal, quad } = DataFactory;
const WORLD = "world-a";
const RTL = quad(
  namedNode("urn:a"),
  namedNode("urn:b"),
  literal("x", { language: "ar", direction: "rtl" }),
);

async function withStore(
  run: (store: D1RdfjsStore, substrate: TestD1) => Promise<void>,
  worldId?: string,
): Promise<void> {
  const substrate = await createTestD1();
  try {
    const store = new D1RdfjsStore({
      connection: substrate.connection,
      worldId,
      schemaBuilder: new D1SchemaBuilder(32, { worldId }),
    });
    await store.ensureSchema();
    await run(store, substrate);
  } finally {
    await substrate.dispose();
  }
}

async function storedIds(substrate: TestD1): Promise<string[]> {
  const { rows } = await substrate.connection.execute<{ quad_id: string }>({
    sql: "SELECT quad_id FROM quads ORDER BY quad_id",
  });
  return rows.map((row) => row.quad_id);
}

async function directionColumns(substrate: TestD1): Promise<number> {
  const { rows } = await substrate.connection.execute<{ name: string }>({
    sql: "PRAGMA table_info(quads)",
  });
  return rows.filter((row) => row.name === "o_direction").length;
}

function objectOf(quads: rdfjs.Quad[]): rdfjs.Literal {
  assert.deepStrictEqual(quads.length, 1);
  return quads[0]!.object as rdfjs.Literal;
}

for (const worldId of [undefined, WORLD]) {
  test(`a directional literal reads back with its direction (worldId: ${worldId})`, async () => {
    await withStore(async (store, substrate) => {
      store.addQuad(RTL);
      await store.flush();
      const read = await store.getQuads(namedNode("urn:a"), null, null, null);
      const object = objectOf(read);
      assert.deepStrictEqual(object.language, "ar");
      assert.deepStrictEqual(object.direction, "rtl");
      assert.deepStrictEqual(read[0]!.equals(RTL), true);
      // The id of what is read is the id of its row.
      assert.deepStrictEqual(hashQuads(read), await storedIds(substrate));
      // Matching by object tells the directions apart.
      assert.deepStrictEqual(
        (await store.getQuads(null, null, RTL.object, null)).length,
        1,
      );
      const plain = literal("x", "ar");
      assert.deepStrictEqual(
        (await store.getQuads(null, null, plain, null)).length,
        0,
      );
      const ltr = literal("x", { language: "ar", direction: "ltr" });
      assert.deepStrictEqual(
        (await store.getQuads(null, null, ltr, null)).length,
        0,
      );
    }, worldId);
  });
}

test("a database without quads.o_direction gains it on ensureSchema, and old rows read back unchanged", async () => {
  await withStore(async (store, substrate) => {
    // Swap quads for the shape it had before the column existed.
    const legacy = new D1SchemaBuilder(32, { worldId: WORLD })
      .buildD1QuadsTable()
      .replace(", o_direction TEXT", "");
    assert.doesNotMatch(legacy, /o_direction/);
    await substrate.connection.execute({ sql: "DROP TABLE quads" });
    await substrate.connection.execute({ sql: legacy });
    const old = quad(
      namedNode("urn:s"),
      namedNode("urn:p"),
      literal("y", "en"),
    );
    const [oldId] = hashQuads([old]);
    await substrate.connection.execute({
      sql:
        "INSERT INTO quads (quad_id, s, s_type, p, o, o_type, o_datatype, o_lang, g, g_type, world_id) " +
        "VALUES (?, 'urn:s', 'NamedNode', 'urn:p', 'y', 'Literal', " +
        "'http://www.w3.org/1999/02/22-rdf-syntax-ns#langString', 'en', '', 'DefaultGraph', ?)",
      args: [oldId!, WORLD],
    });
    assert.deepStrictEqual(await directionColumns(substrate), 0);

    await store.ensureSchema();
    await store.ensureSchema();
    assert.deepStrictEqual(await directionColumns(substrate), 1);

    const before = await store.getQuads(namedNode("urn:s"), null, null, null);
    assert.deepStrictEqual(before[0]!.equals(old), true);
    assert.deepStrictEqual(objectOf(before).direction ?? "", "");
    assert.deepStrictEqual(
      (await store.getQuads(null, null, old.object, null)).length,
      1,
    );
    assert.deepStrictEqual(await storedIds(substrate), [oldId]);

    store.addQuad(RTL);
    await store.flush();
    const read = await store.getQuads(namedNode("urn:a"), null, null, null);
    assert.deepStrictEqual(objectOf(read).direction, "rtl");
  }, WORLD);
});

test("ensureSchema tolerates another isolate adding o_direction first", async () => {
  await withStore(async (store, substrate) => {
    const connection = substrate.connection;
    const execute = connection.execute.bind(connection);
    let hidden = false;
    await execute({ sql: "DELETE FROM worlds_data_plane_setup" });
    // The first look at quads misses the column, as if another isolate added it meanwhile.
    connection.execute = (async (statement: { sql: string }) => {
      const result = await execute(statement as never);
      if (
        !hidden &&
        statement.sql.includes("pragma_table_info('quads') WHERE")
      ) {
        hidden = true;
        return { ...result, rows: [] };
      }
      return result;
    }) as typeof connection.execute;
    await store.ensureSchema();
    assert.deepStrictEqual(hidden, true);
    assert.deepStrictEqual(await directionColumns(substrate), 1);
  });
});

test("ensureColumn still fails when the column cannot be added", async () => {
  const substrate = await createTestD1();
  try {
    // No quads table: the ALTER fails and no one else added the column.
    await rejected(() =>
      ensureColumn(substrate.connection, "quads", "o_direction"),
    );
  } finally {
    await substrate.dispose();
  }
});
