import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  InvalidShapesError,
  ShaclViolationError,
} from "@wazootech/worlds-sdk/shacl";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { holdBatch } from "@/cloudflare/provenance/provenance-test-helpers.ts";
import { rejected } from "../../../test/thrown.ts";
import {
  dataRows,
  openWorld,
  PERSON_SHAPE,
  withD1,
} from "./shacl-test-helpers.ts";
import { SHAPES_GRAPHS } from "./shapes-graph.ts";

const [OLD, NEW] = SHAPES_GRAPHS as [string, string];
const AGE_SHAPE = `
  ex:Aged a sh:NodeShape ; sh:targetClass ex:Person ; sh:property ex:Age .
  ex:Age sh:path ex:age ; sh:minCount 1 .
`;

/** dropWorldIndexes leaves the database as a large one that has none of them. */
async function dropWorldIndexes({ connection }: TestD1): Promise<void> {
  for (const name of ["object", "subject", "predicate", "graph"]) {
    await connection.execute({ sql: `DROP INDEX idx_quads_world_${name}` });
  }
}

/** addQuads stores quads in one graph of a world, without a check. */
async function addQuads(
  { connection }: TestD1,
  options: { worldId: string; graph: string; quads: number },
): Promise<void> {
  const { worldId, graph, quads } = options;
  await connection.execute({
    sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${quads})
      INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type, world_id)
      SELECT ? || i, 'urn:' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', ?, 'NamedNode', ? FROM n`,
    args: [graph, graph, worldId],
  });
}

/** counted adds up the rows that D1 says it read, in batches too. */
function counted(database: D1DatabaseLike) {
  type Statement = ReturnType<D1DatabaseLike["prepare"]>;
  type Reply = { meta?: { rows_read?: number } };
  const originals = new WeakMap<Statement, Statement>();
  const state = { rows: 0 };
  const count = (reply: unknown) => {
    state.rows += (reply as Reply).meta?.rows_read ?? 0;
  };
  const wrap = (statement: Statement): Statement => {
    const wrapped: Statement = {
      bind: (...values) => wrap(statement.bind(...values)),
      first: () => statement.first(),
      run: () => statement.run(),
      all: async <T>() => {
        const reply = await statement.all<T>();
        count(reply);
        return reply;
      },
    };
    originals.set(wrapped, statement);
    return wrapped;
  };
  const wrapped: D1DatabaseLike = {
    prepare: (sql) => wrap(database.prepare(sql)),
    exec: (sql) => database.exec(sql),
    batch: async (statements) => {
      const replies = await database.batch(
        statements.map((statement) => originals.get(statement)!),
      );
      replies.forEach(count);
      return replies;
    },
  };
  return { database: wrapped, state };
}

for (const kind of ["own database", "shared", "shared, no world indexes"]) {
  const worldId = kind === "own database" ? undefined : "w";

  test(`a rule at either address, or at both, rejects a bad write (${kind})`, async () => {
    // Opening a database that lacks the indexes would add them.
    const large = kind === "shared, no world indexes";
    for (const graphs of [[OLD], [NEW], [OLD, NEW]]) {
      await withD1(async (d1) => {
        const setup = await openWorld(d1, { worldId });
        if (worldId) {
          await addQuads(d1, { worldId: "other", graph: "", quads: 5001 });
        }
        if (large) await dropWorldIndexes(d1);
        const warn = mock.method(console, "warn", () => {});
        const { database } = counted(d1.database);
        const world = await openWorld({ ...d1, database }, { worldId });
        warn.mock.restore();
        assert.strictEqual(warn.mock.callCount(), large ? 1 : 0);

        // Before there are any, the same write is fine.
        await setup.update(`INSERT DATA { ex:ann a ex:Person }`);
        for (const graph of graphs) {
          await world.addShapes(
            graph === OLD ? PERSON_SHAPE : AGE_SHAPE,
            graph,
          );
        }
        const bad = [
          ...(graphs.includes(OLD) ? [`ex:age 4`] : []),
          ...(graphs.includes(NEW) ? [`ex:name "Bob"`] : []),
        ];
        for (const fact of bad) {
          const error = await rejected(
            () => world.update(`INSERT DATA { ex:bob a ex:Person ; ${fact} }`),
            ShaclViolationError,
          );
          assert.deepStrictEqual(error.violations.length, 1);
        }
        await world.update(
          `INSERT DATA { ex:bob a ex:Person ; ex:name "Bob" ; ex:age 4 }`,
        );
      });
    }
  });
}

test("a write that overlaps the first shapes at the new address is checked", () =>
  withD1(async (d1) => {
    for (const worldId of ["a", "b"]) {
      const held = holdBatch(d1.database);
      const early = await openWorld(d1, { worldId });
      const late = await openWorld(
        { ...d1, database: held.database },
        { worldId },
      );
      const pending = late.update(`INSERT DATA { ex:bob a ex:Person }`);
      pending.catch(() => {});
      await Promise.race([held.reached, pending]);
      await early.addShapes(PERSON_SHAPE, NEW);
      held.release();
      await assert.rejects(pending, ShaclViolationError);
    }
    assert.deepStrictEqual(await dataRows(d1), []);
  }));

test("shapes move to the new address in one update, and stay in force", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1);
    const listed = PERSON_SHAPE + `ex:PersonName sh:in ( "Ann" "Bob" ) .`;
    await world.addShapes(listed);
    await world.update(`
      DELETE { GRAPH <${OLD}> { ?s ?p ?o } } INSERT { GRAPH <${NEW}> { ?s ?p ?o } }
      WHERE { GRAPH <${OLD}> { ?s ?p ?o } }
    `);
    const { rows } = await d1.connection.execute({
      sql: "SELECT DISTINCT g FROM quads",
    });
    assert.deepStrictEqual(rows, [{ g: NEW }]);
    await world.update(`INSERT DATA { ex:bob a ex:Person ; ex:name "Bob" }`);
    await rejected(
      () => world.update(`INSERT DATA { ex:cat a ex:Person ; ex:name "Cat" }`),
      ShaclViolationError,
    );
  }));

test("the most shapes a world may have counts both addresses", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, { worldId: "w" });
    await addQuads(d1, { worldId: "w", graph: OLD, quads: 5_000 });
    await addQuads(d1, { worldId: "w", graph: NEW, quads: 5_000 });
    await world.update(`INSERT DATA { ex:a ex:p ex:b }`);
    await rejected(
      () => world.addShapes(`ex:a ex:p ex:b`, NEW),
      InvalidShapesError,
    );
  }));

test("a write to a world without shapes never reads the whole world", async () => {
  for (const indexed of [true, false]) {
    for (const analyzed of [false, true]) {
      await withD1(async (d1) => {
        const worldId = "w";
        await openWorld(d1, { worldId });
        await addQuads(d1, { worldId, graph: "", quads: 6_000 });
        for (const other of ["x", "y"]) {
          await addQuads(d1, { worldId: other, graph: OLD, quads: 30 });
          await addQuads(d1, { worldId: other, graph: NEW, quads: 20 });
        }
        // Many small worlds make the statistics favor looking up the world.
        for (let i = 0; i < 20; i++) {
          await addQuads(d1, { worldId: `small-${i}`, graph: "", quads: 5 });
        }
        if (!indexed) await dropWorldIndexes(d1);
        if (analyzed) await d1.connection.execute({ sql: "ANALYZE" });
        const { database, state } = counted(d1.database);
        const warn = mock.method(console, "warn", () => {});
        const world = await openWorld({ ...d1, database }, { worldId });
        warn.mock.restore();
        state.rows = 0;
        await world.update(`INSERT DATA { ex:a ex:p ex:b }`);
        // Without the indexes, the check and the batch each read what other
        // worlds have at the new address: 40 rows.
        const most = indexed ? 5 : 85;
        assert.ok(
          state.rows <= most,
          `${state.rows} rows, indexed ${indexed}, analyzed ${analyzed}`,
        );
      });
    }
  }
});
