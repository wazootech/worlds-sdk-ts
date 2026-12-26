import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { buildMatchQuadsOfTerms } from "@/cloudflare/quad-store/d1-quad-small-sql.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import type { MatchAnyTerms } from "./match-d1-terms.ts";
import { D1RdfjsStore } from "./mod.ts";

const { quad } = DataFactory;
const PAGE = 100;
const NAME = namedNode("urn:name");
const TEAM = namedNode("urn:team");
const ONE = namedNode("urn:one");
const G = namedNode("urn:g");
const SHARED = namedNode("urn:shared");
const INTEGER = namedNode("http://www.w3.org/2001/XMLSchema#integer");
const person = (index: number) => namedNode(`urn:p${index}`);
const range = <T>(length: number, make: (index: number) => T): T[] =>
  Array.from({ length }, (_, index) => make(index));

/** world has 400 people in one of 40 teams, and three terms with 150 quads or more. */
const world = (): rdfjs.Quad[] => [
  ...range(400, (index) => [
    quad(person(index), NAME, literal(`N${index}`)),
    quad(person(index), TEAM, namedNode(`urn:team${index % 40}`)),
    quad(person(index), ONE, literal("1"), G),
  ]).flat(),
  ...range(150, (index) => quad(person(index), ONE, literal("1", INTEGER))),
  ...range(150, (index) => quad(SHARED, NAME, literal(`shared ${index}`))),
];

/** openings are how a database can hold the world. */
const openings = {
  "a database of its own": { worldId: undefined, indexed: false },
  "a shared database": { worldId: "world-a", indexed: false },
  "a shared database with the world indexes": {
    worldId: "world-a",
    indexed: true,
  },
};

/** open stores the world, next to ten others that say more about urn:shared. */
async function open(
  d1: TestD1,
  { worldId, indexed }: (typeof openings)[keyof typeof openings],
) {
  const connection = new BilledConnection(d1.database, indexed);
  const store = new D1RdfjsStore({ connection, worldId, matchPageSize: PAGE });
  await store.ensureSchema();
  await store.applyPatch({ insertions: world(), deletions: [] });
  if (worldId) {
    await connection.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1499)
        INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, g, g_type)
        SELECT 'other' || i, 'other-' || (i % 10), ?, 'NamedNode', ?, i, 'Literal', '', 'DefaultGraph' FROM n`,
      args: [SHARED.value, NAME.value],
    });
    // Another world says the same about some people, in less than a page.
    await connection.execute({
      sql: `INSERT INTO quads (quad_id, world_id, s, s_type, p, o, o_type, o_datatype, g, g_type)
        SELECT 'copy' || quad_id, 'other-copy', s, s_type, p, o, o_type, o_datatype, g, g_type
        FROM quads WHERE world_id = ? AND p = ? AND s LIKE 'urn:p24_'`,
      args: [worldId, NAME.value],
    });
  }
  if (!indexed) {
    for (const sql of D1_WORLD_INDEXES) {
      const name = /idx_\w+/.exec(sql)![0];
      await connection.execute({ sql: `DROP INDEX IF EXISTS ${name}` });
    }
  }
  connection.worldIndexed = indexed;
  connection.rowsRead = connection.queries = 0;
  return { store, connection };
}

async function idsOf(stream: rdfjs.Stream<rdfjs.Quad>): Promise<string[]> {
  const ids: string[] = [];
  await new Promise((resolve, reject) => {
    stream.on("data", (found: rdfjs.Quad) => ids.push(hashQuad(found)));
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  return ids.sort();
}

const asks: Record<string, MatchAnyTerms> = {
  "one subject": [[person(3)], NAME, null, null],
  "many subjects": [range(250, person), NAME, null, null],
  "many subjects, any predicate": [range(130, person), null, null, null],
  "subjects with an object": [
    range(100, person),
    TEAM,
    [namedNode("urn:team3")],
    null,
  ],
  "subjects in a graph": [range(20, person), null, null, G],
  "a subject with more than a page": [
    [person(1), SHARED, person(2)],
    NAME,
    null,
    null,
  ],
  "many objects": [
    null,
    TEAM,
    range(12, (n) => namedNode(`urn:team${n}`)),
    null,
  ],
  "objects of a subject": [
    [person(5)],
    TEAM,
    [ONE, namedNode("urn:team5")],
    null,
  ],
  "literals with the same text and more than a page": [
    null,
    ONE,
    [literal("1"), literal("1", INTEGER), literal("2")],
    null,
  ],
  "terms that nothing has": [[namedNode("urn:none")], NAME, null, null],
};

/** wantedOf is what matchAny should give: what match gives for each term. */
async function wantedOf(
  store: D1RdfjsStore,
  [subjects, predicate, objects, graph]: MatchAnyTerms,
): Promise<string[]> {
  const wanted: string[] = [];
  for (const subject of subjects ?? [null]) {
    for (const object of objects ?? [null]) {
      const stream = store.match(subject, predicate, object, graph);
      wanted.push(...(await idsOf(stream)));
    }
  }
  return wanted.sort();
}

for (const [kind, opening] of Object.entries(openings)) {
  test(`matchAny gives what match gives for each term, in ${kind}`, async () => {
    const d1 = await createTestD1();
    try {
      const { store, connection } = await open(d1, opening);
      const found = await idsOf(
        store.matchAny(range(250, person), NAME, null, null)!,
      );
      assert.equal(found.length, 250);
      assert.equal(connection.queries, 3);
      // The 10 are what the other world says about the same people.
      assert.ok(
        connection.rowsRead <= 4 * 250 + 10,
        `${connection.rowsRead} rows`,
      );

      for (const [name, ask] of Object.entries(asks)) {
        const ids = await idsOf(store.matchAny(...ask)!);
        assert.deepEqual(ids, await wantedOf(store, ask), name);
      }
      assert.equal(store.matchAny([ONE, G], null, [ONE, G], null), null);
      const people = range(3, person);
      for (const [some, others] of [
        [[], people],
        [people, []],
        [[], null],
      ]) {
        const none = store.matchAny(some, null, others, null)!;
        assert.deepEqual(await idsOf(none), []);
      }

      // A term with many quads, here and in other worlds, comes at the price of
      // a few queries more than reading the pattern once.
      connection.rowsRead = 0;
      await idsOf(store.match(null, NAME, null, null));
      const whole = connection.rowsRead;
      connection.rowsRead = 0;
      const terms = [SHARED, ...range(200, person)];
      await idsOf(store.matchAny(terms, NAME, null, null)!);
      const most = whole + 16 * PAGE;
      assert.ok(connection.rowsRead <= most, `${connection.rowsRead} rows`);
    } finally {
      await d1.dispose();
    }
  });
}

test("matchAny splits terms with much text over several queries", async () => {
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database);
    const store = new D1RdfjsStore({ connection });
    await store.ensureSchema();
    const long = [
      ...range(5, (n) => literal(`${n}${"x".repeat(400_000)}`)),
      // JSON writes these control characters with six bytes, and a line end with two.
      ...range(2, (n) => literal(`${n}${"\u0001".repeat(290_000)}`)),
      literal("\n".repeat(1_100_000)),
    ];
    const insertions = long.map((text) => quad(ONE, NAME, text));
    await store.applyPatch({ insertions, deletions: [] });
    connection.queries = 0;
    const found = await idsOf(store.matchAny(null, NAME, long, null)!);
    assert.deepEqual(found, insertions.map((one) => hashQuad(one)).sort());
    assert.ok(connection.queries >= 2);
  } finally {
    await d1.dispose();
  }
});

test("matchAny gives a literal of two terms once", async () => {
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database);
    const store = new D1RdfjsStore({ connection, matchPageSize: PAGE });
    await store.ensureSchema();
    const [plain, english] = [literal("hi"), literal("hi", "en")];
    const insertions = range(150, (n) => quad(person(n), NAME, english));
    await store.applyPatch({ insertions, deletions: [] });
    // A row without a datatype matches both terms.
    await connection.execute({ sql: "UPDATE quads SET o_datatype = NULL" });
    const terms = [plain, english];
    const found = await idsOf(store.matchAny(null, NAME, terms, null)!);
    assert.deepEqual(found, insertions.map((one) => hashQuad(one)).sort());
  } finally {
    await d1.dispose();
  }
});

test("matchAny takes about one query for each term with many quads", async () => {
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database);
    const store = new D1RdfjsStore({ connection, matchPageSize: PAGE });
    await store.ensureSchema();
    const teams = range(20, (index) => namedNode(`urn:team${index}`));
    const insertions = range(1200, (index) =>
      quad(person(index), TEAM, teams[index % 20]!),
    );
    await store.applyPatch({ insertions, deletions: [] });
    connection.queries = connection.rowsRead = 0;
    const found = await idsOf(store.matchAny(null, TEAM, teams, null)!);
    assert.equal(found.length, 1200);
    assert.ok(connection.queries <= 23, `${connection.queries} queries`);
    assert.ok(connection.rowsRead <= 4 * 1200, `${connection.rowsRead} rows`);
  } finally {
    await d1.dispose();
  }
});

test("a lookup asks for its terms in order", () => {
  // SQLite happens to give them in order without being asked, so no result shows
  // it. If that changed, a lookup would lose quads of the terms it leaves for later.
  const { sql } = buildMatchQuadsOfTerms(
    { column: "s", values: ["urn:a", "urn:b"] },
    { subject: null, predicate: NAME, object: null, graph: null },
    { limit: 10, maxRowBytes: 1000 },
  );
  assert.match(sql, /ORDER BY terms\.rowid LIMIT 10\b/);
});
