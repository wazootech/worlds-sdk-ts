import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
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

test("a check counts more only when it has to, and only the world's quads", async () => {
  await withQuads(
    [{ size: 10 * PAGE }, { size: 50, world: "other" }],
    async (connection) => {
      const check = new WholeReadCheck({
        connection,
        worldId: "w",
        pattern,
        pageSize: PAGE,
      });
      for (const [wasted, isCheaper, queries] of [
        [PAGE - 1, false, 0],
        [1, false, 1], // counts four pages
        [3 * PAGE - 1, false, 1],
        [1, false, 2], // counts up to 16 pages, and finds 10
        [6 * PAGE - 1, false, 2],
        [1, true, 2],
      ] as const) {
        assert.equal(await check.isCheaper(wasted), isCheaper);
        assert.equal(connection.queries, queries);
      }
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

// With this page, a query skips 6 quads for the cost of returning one.
const LARGE_PAGE = 1000;

test("a large term is compared with the pattern", async () => {
  const other = { subject: "urn:a", graph: "urn:other" };
  for (const [unasked, elsewhere, isCheaper] of [
    [2000, 11_990, false],
    [2000, 12_000, true],
    [5000, 29_990, false],
    [5000, 30_000, true],
    [LARGE_PAGE, 1010, true],
  ] as const) {
    const facts = [{ size: unasked }, { ...other, size: elsewhere }];
    await withQuads(facts, async (connection) => {
      for (const predicate of [P, null]) {
        connection.rowsRead = 0;
        const check = new WholeReadCheck({
          connection,
          worldId: "w",
          pattern: { ...pattern, predicate },
          pageSize: LARGE_PAGE,
        });
        const term = { ...pattern, predicate, subject: namedNode("urn:a") };
        assert.equal(await check.isCheaperThan(term), isCheaper);
        const { rowsRead } = connection;
        const most = 2 * (unasked + elsewhere) + 100;
        assert.ok(rowsRead <= most, `${rowsRead} rows, of ${most}`);
      }
    });
  }
});

test("large terms add up, with the queries that they take", async () => {
  const subjects = ["urn:a", "urn:b", "urn:c"];
  const facts = subjects.map((subject) => ({
    size: 10_000,
    subject,
    graph: "urn:other",
  }));
  await withQuads([{ size: 8000 }, ...facts], async (connection) => {
    const check = new WholeReadCheck({
      connection,
      worldId: "w",
      pattern,
      pageSize: LARGE_PAGE,
    });
    const answers = [];
    for (const subject of subjects) {
      const term = { ...pattern, subject: namedNode(subject) };
      answers.push(await check.isCheaperThan(term));
    }
    // Each costs as much as 3,333 returned quads: a sixth of its own, and two queries.
    assert.deepEqual(answers, [false, false, true]);
    // The pattern is counted to 4,000 and then to its end, and the terms four times.
    assert.equal(connection.queries, 6);
  });
});

test("a switch in the middle of a text gives no quad again", async () => {
  await withQuads([{ size: 3 * PAGE }], async (connection) => {
    const languages = ["", "en", "fr", "de", "es", "it"];
    await connection.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
        INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, o_lang, g, g_type)
        SELECT 'hi' || i, 'w', 'urn:x' || i, 'NamedNode', 'urn:p', 'hi', 'Literal', NULLIF(json_extract(?, '$[' || (i % 6) || ']'), ''), '', 'DefaultGraph' FROM n`,
      args: [JSON.stringify(languages)],
    });
    const store = new D1RdfjsStore({
      connection,
      worldId: "w",
      matchPageSize: PAGE,
    });
    let countedTerms = 0;
    const execute = connection.execute.bind(connection);
    connection.execute = (statement) => {
      const { sql, args = [] } = statement;
      if (sql.includes("COUNT(*)") && args.includes("hi")) countedTerms++;
      return execute(statement);
    };
    const terms = languages.map((language) =>
      DataFactory.literal("hi", language || undefined),
    );
    const found = await collectQuads(store.matchAny(null, P, terms, GRAPH)!);
    const subjects = found.map(({ subject }) => subject.value);
    assert.equal(new Set(subjects).size, 30);
    assert.equal(subjects.length, 30);
    // It read some of the terms by themselves, and then the whole pattern.
    assert.ok(countedTerms > 0 && countedTerms < terms.length);
  });
});

test("a pattern with a subject and an object is never read whole", async () => {
  const facts = [
    { size: 1, subject: "urn:a" },
    { size: 20 * PAGE, subject: "urn:a", graph: "urn:other" },
  ];
  await withQuads(facts, async (connection) => {
    const store = new D1RdfjsStore({
      connection,
      worldId: "w",
      matchPageSize: PAGE,
    });
    const statements: string[] = [];
    const execute = connection.execute.bind(connection);
    connection.execute = (statement) => {
      statements.push(statement.sql);
      return execute(statement);
    };
    const objects = Array.from({ length: 30 }, (_, index) =>
      namedNode(`urn:o${index + 1}`),
    );
    const stream = store.matchAny([namedNode("urn:a")], P, objects, GRAPH)!;
    assert.equal((await collectQuads(stream)).length, 1);
    assert.ok(!statements.some((sql) => sql.includes("COUNT(*)")));
  });
});

test("a page size of 0 or with a fraction is rounded", async () => {
  const facts = [
    { size: 5, subject: "urn:a" },
    { size: 40, subject: "urn:a", graph: "urn:other" },
    { size: 5, subject: "urn:unasked" },
  ];
  await withQuads(facts, async (connection) => {
    for (const matchPageSize of [0, 2.7]) {
      const store = new D1RdfjsStore({
        connection,
        worldId: "w",
        matchPageSize,
      });
      const stream = store.matchAny([namedNode("urn:a")], P, null, GRAPH)!;
      assert.equal((await collectQuads(stream)).length, 5);
    }
  });
});

test("long texts of other graphs are not fetched", async () => {
  await withQuads([{ size: 1, subject: "urn:a" }], async (connection) => {
    await connection.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
        INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, g, g_type)
        SELECT 'long' || i, 'w', 'urn:a', 'NamedNode', 'urn:p', i || hex(zeroblob(50000)), 'Literal', 'urn:other', 'NamedNode' FROM n`,
    });
    const options = { connection, worldId: "w", matchPageSize: PAGE };
    const store = new D1RdfjsStore(options);
    let bytes = 0;
    const execute = connection.execute.bind(connection);
    connection.execute = async (statement) => {
      const result = await execute(statement);
      bytes += JSON.stringify(result.rows).length;
      return result as never;
    };
    const stream = store.matchAny([namedNode("urn:a")], P, null, GRAPH)!;
    assert.equal((await collectQuads(stream)).length, 1);
    assert.ok(bytes < 100_000, `${bytes} bytes`);
  });
});

test("destroy during a whole read stops before the next page even without matches", async () => {
  const facts = [
    { size: PAGE + 1, subject: "urn:a", graph: "urn:other" },
    { size: PAGE + 1, subject: "urn:b" },
  ];
  await withQuads(facts, async (connection) => {
    const options = { connection, worldId: "w", matchPageSize: PAGE };
    const store = new D1RdfjsStore(options);
    const stream = store.matchAny([namedNode("urn:a")], P, null, GRAPH)!;
    const execute = connection.execute.bind(connection);
    let pages = 0;
    await new Promise<void>((resolve, reject) => {
      connection.execute = <Row>(statement: D1Statement) => {
        if (!statement.sql.includes("ORDER BY quad_id"))
          return execute<Row>(statement);
        pages++;
        const pending = execute<Row>(statement);
        stream.destroy();
        pending.then(() => setImmediate(resolve), reject);
        return pending;
      };
      stream.on("error", reject);
      stream.on("end", () => reject(new Error("expected a whole read")));
    });
    assert.equal(pages, 1);
  });
});
