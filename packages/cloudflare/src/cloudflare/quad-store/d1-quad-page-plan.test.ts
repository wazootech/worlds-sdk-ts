import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";
import { buildMatchQuadsPage } from "./d1-quad-page-sql.ts";

const [subject, predicate, object, graph] = ["s", "p", "o", "g"].map((name) =>
  DataFactory.namedNode(`urn:${name}`),
);

const ANY = { subject: null, predicate: null, object: null, graph: null };

/** PLANS are patterns and the index that finds the fewest rows for them. */
const PLANS = [
  [{ subject, object }, "idx_quads_world_subject (world_id=? AND s=?)"],
  [{ subject, object, graph }, "idx_quads_world_subject (world_id=? AND s=?)"],
  [{ subject, graph }, "idx_quads_world_subject (world_id=? AND s=?)"],
  [{ object, graph }, "idx_quads_world_object (world_id=? AND o=?)"],
  [
    { subject, predicate, object, graph },
    "idx_quads_world_subject (world_id=? AND s=? AND p=?)",
  ],
  [
    { predicate, object, graph },
    "idx_quads_world_object (world_id=? AND o=? AND p=?)",
  ],
] as const;

test("a page is found by its subject, else its object, whichever index is newer", async () => {
  const { connection, dispose } = await createTestD1();
  try {
    const schema = new D1SchemaBuilder(32, { worldId: "w1" });
    for (const sql of schema.buildTables()) await connection.execute({ sql });
    for (const indexes of [D1_WORLD_INDEXES, [...D1_WORLD_INDEXES].reverse()]) {
      for (const sql of indexes) await connection.execute({ sql });
      for (const [pattern, index] of PLANS) {
        const { sql, args } = buildMatchQuadsPage(
          { ...ANY, ...pattern },
          { limit: 10, maxRowBytes: 1000, worldIndexed: true },
          "w1",
        );
        const { rows } = await connection.execute<{ detail: string }>({
          sql: `EXPLAIN QUERY PLAN ${sql}`,
          args,
        });
        const plan = rows.map(({ detail }) => detail);
        assert.deepStrictEqual(plan, [`SEARCH quads USING INDEX ${index}`]);
      }
      for (const sql of indexes) {
        const [name] = /idx_\w+/.exec(sql)!;
        await connection.execute({ sql: `DROP INDEX ${name}` });
      }
    }
  } finally {
    await dispose();
  }
});
