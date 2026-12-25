import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  D1DatabaseLike,
  D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { openWorld, withD1 } from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { backfillInference } from "./backfill-inference.ts";
import { DERIVED_GRAPHS } from "./derived-graphs.ts";

const [OLD_GRAPH, NEW_GRAPH] = DERIVED_GRAPHS;
/** What only the two graphs together entail is in the derived graph. */
const TWO_GRAPHS = `INSERT DATA {
  GRAPH ex:g1 { ex:Dog rdfs:subClassOf ex:Animal }
  GRAPH ex:g2 { ex:rex a ex:Dog }
}`;

/** backfill runs a backfill and lists the SQL of each batch it wrote. */
async function backfill(d1: TestD1, worldId?: string) {
  const batches: string[][] = [];
  const sqlOf = new WeakMap<object, string>();
  const database: D1DatabaseLike = {
    exec: (sql) => d1.database.exec(sql),
    prepare: (sql) => {
      const statement = d1.database.prepare(sql);
      const spy = {
        all: () => statement.all(),
        bind: (...args: Parameters<typeof statement.bind>) => {
          const bound = statement.bind(...args);
          sqlOf.set(bound, sql);
          return bound;
        },
      };
      return spy as typeof statement;
    },
    batch: (statements) => {
      batches.push(statements.map((one) => sqlOf.get(one) ?? "?"));
      return d1.database.batch(statements);
    },
  };
  return { report: await backfillInference({ database, worldId }), batches };
}

async function derivedRows(d1: TestD1, where = "TRUE") {
  const statement: D1Statement = {
    sql: `SELECT s, o, g FROM quads WHERE derived = 1 AND ${where} ORDER BY quad_id`,
  };
  const { rows } =
    await d1.connection.execute<Record<string, string>>(statement);
  return rows;
}

for (const worldId of [undefined, "world-a"]) {
  const scope = worldId ?? "unscoped";

  test(`a backfill writes nothing when nothing changed (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, { worldId });
      // The last fact is stated, and follows from the others as well.
      await world.update(
        "INSERT DATA { ex:Dog rdfs:subClassOf ex:Animal . ex:rex a ex:Dog . ex:fido a ex:Dog , ex:Animal }",
      );
      const first = await backfill(d1, worldId);
      assert.equal(first.report.derivedWritten, 1);
      assert.equal(first.batches.length, 1);
      const before = await derivedRows(d1);

      const again = await backfill(d1, worldId);
      assert.deepEqual(again.batches, []);
      assert.deepEqual(again.report, first.report);
      assert.deepEqual(await derivedRows(d1), before);
    }));

  test(`a backfill moves inferred facts to the new address, and adds before it removes (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, { worldId });
      await world.update(TWO_GRAPHS);
      await backfill(d1, worldId);
      // As an earlier version stored it. Its id is that of another graph.
      await d1.connection.execute({
        sql: "UPDATE quads SET g = ?, quad_id = 'old' WHERE derived = 1",
        args: [OLD_GRAPH!],
      });

      const { report, batches } = await backfill(d1, worldId);
      assert.deepEqual([report.derivedWritten, report.derivedRemoved], [1, 1]);
      const rows = await derivedRows(d1);
      assert.deepEqual(
        rows.map((row) => row.g),
        [NEW_GRAPH],
      );
      assert.equal(batches.length, 1);
      assert.match(batches[0]![1]!, /^INSERT OR IGNORE INTO quads/);
      assert.match(batches[0]![2]!, /^DELETE FROM quads WHERE derived = 1/);
    }));
}

test("a backfill removes more stale facts than one read returns, and only its world's", () =>
  withD1(async (d1) => {
    const stale = 10_001;
    for (const worldId of ["world-a", "world-b"]) {
      const world = await openWorld(d1, { worldId });
      await world.update("INSERT DATA { ex:rex a ex:Dog }");
      await d1.connection.execute({
        sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${stale})
          INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, g, g_type, derived)
          SELECT printf('%05d-stale', i), ?, 'urn:s' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', '', 'DefaultGraph', 1 FROM n`,
        args: [worldId],
      });
    }
    const { report } = await backfill(d1, "world-a");
    assert.equal(report.derivedRemoved, stale);
    assert.equal(report.derivedWritten, 0);
    assert.equal((await derivedRows(d1, "world_id = 'world-a'")).length, 0);
    assert.equal((await derivedRows(d1, "world_id = 'world-b'")).length, stale);
  }));
