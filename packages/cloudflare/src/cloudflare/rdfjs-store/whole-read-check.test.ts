import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { collectQuads } from "./d1-rdfjs-store-read.ts";
import { namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { D1RdfjsStore } from "./mod.ts";
import { WholeReadCheck } from "./whole-read-check.ts";

const PAGE = 10;
const P = namedNode("urn:p");
const GRAPH = DataFactory.defaultGraph();
const pattern = { subject: null, predicate: P, object: null, graph: GRAPH };

/** Facts are `size` quads of a subject, in a graph of a world. */
interface Facts {
  size: number;
  subject?: string;
  graph?: string;
  world?: string;
}

/** withQuads opens a database with these facts and P as their predicate. */
async function withQuads(
  facts: Facts[],
  run: (connection: BilledConnection) => Promise<void>,
): Promise<void> {
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database, true);
    await new D1RdfjsStore({ connection, worldId: "w" }).ensureSchema();
    for (const one of facts) {
      const { size, subject = "urn:s", graph = "", world = "w" } = one;
      await connection.execute({
        sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
          INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, g, g_type)
          SELECT ? || i, ?, ?, 'NamedNode', 'urn:p', 'urn:o' || i, 'NamedNode', ?, ? FROM n`,
        args: [
          size,
          `${world} ${graph} ${subject} `,
          world,
          subject,
          graph,
          graph ? "NamedNode" : "DefaultGraph",
        ],
      });
    }
    connection.worldIndexed = true;
    connection.queries = connection.rowsRead = 0;
    await run(connection);
  } finally {
    await d1.dispose();
  }
}

test("a check counts at each doubling, and only the world's quads", async () => {
  await withQuads(
    [{ size: PAGE + 1 }, { size: 50, world: "other" }],
    async (connection) => {
      const check = new WholeReadCheck({
        connection,
        worldId: "w",
        pattern,
        pageSize: PAGE,
      });
      assert.equal(await check.isCheaper(PAGE - 1), false);
      assert.equal(connection.queries, 0);
      assert.equal(
        await check.isCheaper(1),
        false,
        "one quad more than wasted",
      );
      assert.equal(connection.queries, 1);
      assert.equal(await check.isCheaper(PAGE - 1), false);
      assert.equal(connection.queries, 1);
      assert.equal(await check.isCheaper(1), true);
      assert.equal(connection.queries, 2);
    },
  );
});

test("as many quads as were wasted are cheaper to read", async () => {
  await withQuads([{ size: PAGE }], async (connection) => {
    const options = { connection, pattern, pageSize: PAGE };
    const check = new WholeReadCheck({ ...options, worldId: "w" });
    assert.equal(await check.isCheaper(PAGE), true);
  });
});

test("in a database of its own, every page counts the whole pattern", async () => {
  // 40 quads are 4 pages, which go through 160 quads.
  await withQuads([{ size: 4 * PAGE }], async (connection) => {
    const options = { connection, pattern, pageSize: PAGE };
    const isCheaper = (wasted: number) =>
      new WholeReadCheck(options).isCheaper(wasted);
    assert.equal(await isCheaper(15 * PAGE), false);
    assert.equal(await isCheaper(16 * PAGE), true);
  });
});

test("a lookup goes on if the pattern has many more quads than it wastes", async () => {
  const facts = [
    { size: 200 * PAGE, subject: "urn:unasked" },
    { size: 1, subject: "urn:a" },
    { size: 5 * PAGE, subject: "urn:a", graph: "urn:other" },
    { size: 1, subject: "urn:b" },
  ];
  await withQuads(facts, async (connection) => {
    const store = new D1RdfjsStore({
      connection,
      worldId: "w",
      matchPageSize: PAGE,
    });
    const terms = [namedNode("urn:a"), namedNode("urn:b")];
    const found = await collectQuads(store.matchAny(terms, P, null, GRAPH)!);
    assert.deepEqual(found.map(({ subject }) => subject.value).sort(), [
      "urn:a",
      "urn:b",
    ]);
    const { queries, rowsRead } = connection;
    assert.ok(queries <= 12, `${queries} queries, of 201 for the pattern`);
    assert.ok(rowsRead <= 250, `${rowsRead} rows, of 2,002 for the pattern`);
  });
});

test("a lookup without quads in other graphs counts nothing", async () => {
  const subjects = Array.from({ length: 5 }, (_, index) => `urn:s${index}`);
  const facts = subjects.map((subject) => ({ size: PAGE / 2, subject }));
  await withQuads(facts, async (connection) => {
    const store = new D1RdfjsStore({
      connection,
      worldId: "w",
      matchPageSize: PAGE,
    });
    const terms = subjects.map((subject) => namedNode(subject));
    const statements: string[] = [];
    const execute = connection.execute.bind(connection);
    connection.execute = (statement) => {
      statements.push(statement.sql);
      return execute(statement);
    };
    const found = await collectQuads(store.matchAny(terms, P, null, GRAPH)!);
    assert.equal(found.length, 25);
    assert.ok(!statements.some((sql) => sql.includes("COUNT(*)")));
  });
});
