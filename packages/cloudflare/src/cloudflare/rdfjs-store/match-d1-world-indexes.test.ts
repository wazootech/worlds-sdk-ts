import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

const { defaultGraph, quad } = DataFactory;
const PAGE = 100;
const MINE = "w1";
const WORLDS = ["w0", MINE, "w2", "w3"];
const n = (name: string) => namedNode(`urn:${name}`);
const DEFAULT = defaultGraph();

/** facts are quads of a world, whose objects name it unless `object` is given. */
function facts(
  world: string,
  predicate: string,
  graph: rdfjs.Quad_Graph,
  count: number,
  { subject, object }: { subject?: string; object?: string } = {},
): rdfjs.Quad[] {
  return Array.from({ length: count }, (_, i) =>
    quad(
      n(subject ?? `${world}:${i}`),
      n(predicate),
      object ? n(object) : literal(`${world} ${predicate} ${i}`),
      graph,
    ),
  );
}

/** worldQuads has little of what the other worlds have much of. */
function worldQuads(world: string): rdfjs.Quad[] {
  const mine = world === MINE;
  const few = (count: number) => (mine ? count : 250);
  return [
    ...facts(world, "common", DEFAULT, 450),
    ...facts(world, "common", n("big"), 150),
    ...facts(world, "common", n("small"), few(5)),
    ...facts(world, "medium", DEFAULT, 60),
    ...facts(world, "medium", n("big"), 20),
    ...facts(world, "rare", DEFAULT, few(5)),
    ...facts(world, "rare", n("big"), few(2)),
    ...facts(world, "type", DEFAULT, 200, { object: "Person" }),
    ...facts(world, "type", n("typed"), few(3), { object: "Dog" }),
    ...facts(world, "likes", DEFAULT, few(3), { object: "Person" }),
    ...facts(world, "item", DEFAULT, few(3), { subject: "shared" }),
    ...(mine ? [] : facts(world, "absent", n("elsewhere"), 250)),
    ...(mine ? facts(world, "item", DEFAULT, 150, { subject: "hub" }) : []),
    ...(mine ? facts(world, "name", DEFAULT, 1, { subject: "hub" }) : []),
    quad(n("hub"), n("knows"), n("Person"), DEFAULT),
    quad(n("hub"), n("knows"), n("Person"), n("small")),
    // The same quad, and so the same id, in every world.
    quad(n("same"), n("label"), literal("same"), DEFAULT),
  ];
}

type Pattern = (rdfjs.Term | null)[];

/** LOOKED_AT are the matches without the graph, where no index has it, or twice the matches. */
const LOOKED_AT: Record<string, number> = {
  "big subject, graph": 153,
  "object, graph": 6,
  "type, graph": 6,
  "subject and object, graph": 2,
  quad: 2,
};

/** CASES name how many quads of the world match, and which look for them in every world. */
const CASES: [string, Pattern, number, "exact" | "every world"][] = [
  ["absent predicate", [null, n("absent"), null, null], 0, "exact"],
  ["rare predicate", [null, n("rare"), null, null], 7, "exact"],
  ["rare, default graph", [null, n("rare"), null, DEFAULT], 5, "exact"],
  ["rare, named graph", [null, n("rare"), null, n("big")], 2, "exact"],
  ["medium predicate", [null, n("medium"), null, null], 80, "exact"],
  ["medium, default graph", [null, n("medium"), null, DEFAULT], 60, "exact"],
  ["common predicate", [null, n("common"), null, null], 605, "exact"],
  ["common, default graph", [null, n("common"), null, DEFAULT], 450, "exact"],
  ["common, small graph", [null, n("common"), null, n("small")], 5, "exact"],
  ["missing graph", [null, null, null, n("none")], 0, "exact"],
  ["graph of others", [null, null, null, n("elsewhere")], 0, "exact"],
  ["small graph", [null, null, null, n("small")], 6, "exact"],
  ["big graph", [null, null, null, n("big")], 172, "exact"],
  ["default graph", [null, null, null, DEFAULT], 874, "exact"],
  ["object", [null, null, n("Dog"), null], 3, "exact"],
  ["object, graph", [null, null, n("Dog"), n("typed")], 3, "exact"],
  ["subject", [n("shared"), null, null, null], 3, "exact"],
  ["subject, default graph", [n("shared"), null, null, DEFAULT], 3, "exact"],
  ["ordinary subject", [n("w1:7"), null, null, null], 5, "exact"],
  ["common object", [null, null, n("Person"), null], 205, "exact"],
  ["big subject", [n("hub"), null, null, null], 153, "exact"],
  ["big subject, graph", [n("hub"), null, null, n("small")], 1, "exact"],
  ["type", [null, n("type"), n("Dog"), null], 3, "exact"],
  ["type, graph", [null, n("type"), n("Dog"), n("typed")], 3, "exact"],
  ["common type", [null, n("type"), n("Person"), null], 200, "exact"],
  ["rare, common object", [null, n("likes"), n("Person"), null], 3, "exact"],
  ["subject, item", [n("shared"), n("item"), null, null], 3, "exact"],
  ["big subject's name", [n("hub"), n("name"), null, null], 1, "exact"],
  ["name, graph", [n("hub"), n("name"), null, DEFAULT], 1, "exact"],
  ["subject, object", [n("hub"), null, n("Person"), null], 2, "every world"],
  [
    "subject and object, graph",
    [n("hub"), null, n("Person"), DEFAULT],
    1,
    "every world",
  ],
  ["triple", [n("hub"), n("knows"), n("Person"), null], 2, "every world"],
  ["quad", [n("hub"), n("knows"), n("Person"), DEFAULT], 1, "every world"],
];

const keys = (quads: rdfjs.Quad[]) =>
  quads
    .map((q) =>
      [q.subject, q.predicate, q.object, q.graph].map((t) => t.value).join(" "),
    )
    .sort();

const expected = ([s, p, o, g]: Pattern) =>
  worldQuads(MINE).filter(
    (q) =>
      (!s || q.subject.equals(s)) &&
      (!p || q.predicate.equals(p)) &&
      (!o || q.object.equals(o)) &&
      (!g || q.graph.equals(g)),
  );

/** read matches the pattern in this world, and says what D1 billed. */
async function read(
  database: D1DatabaseLike,
  [s, p, o, g]: Pattern,
  worldIndexed: boolean,
) {
  const billed = new BilledConnection(database, worldIndexed);
  const quads: rdfjs.Quad[] = [];
  for await (const { quad } of matchD1StoredPages(
    billed,
    PAGE,
    MINE,
    s,
    p,
    o,
    g,
  )) {
    quads.push(quad);
  }
  return { quads, rowsRead: billed.rowsRead };
}

/** readAll checks every case for exactly this world's quads, and lists what each billed. */
async function readAll(database: D1DatabaseLike, worldIndexed: boolean) {
  const rowsRead: number[] = [];
  for (const [name, pattern, count] of CASES) {
    const found = await read(database, pattern, worldIndexed);
    assert.strictEqual(found.quads.length, count, name);
    assert.deepStrictEqual(keys(found.quads), keys(expected(pattern)), name);
    rowsRead.push(found.rowsRead);
  }
  return rowsRead;
}

test("matches in a shared database, with and without the world indexes", async () => {
  const { database, dispose } = await createTestD1();
  const run = (sql: string) => database.prepare(sql).run();
  try {
    for (const worldId of WORLDS) {
      const store = new D1RdfjsStore({
        worldId,
        connection: new D1ConnectionDriver(database, { worldId }),
        schemaBuilder: new D1SchemaBuilder(32, { worldId }),
      });
      await store.ensureSchema();
      await store.applyPatch({
        insertions: worldQuads(worldId),
        deletions: [],
      });
    }

    const indexed = await readAll(database, true);
    for (const [i, [name, pattern, count, kind]] of CASES.entries()) {
      const pages = Math.floor(count / PAGE) + 1;
      const matches = LOOKED_AT[name] ?? count;
      const looks = kind === "exact" ? 0 : 5 * matches * WORLDS.length;
      const most = matches + 2 * pages + looks;
      assert.ok(indexed[i]! <= most, `${name} read ${indexed[i]}`);

      const billed = new BilledConnection(database, true);
      const store = new D1RdfjsStore({ connection: billed, worldId: MINE });
      assert.strictEqual(await store.countQuads(...pattern), count, name);
      // A count finds an object in a graph by either of them.
      const inGraph = !pattern[0] && pattern[2] && pattern[3] ? 874 : 0;
      assert.ok(
        billed.rowsRead <= most + inGraph,
        `${name} counted ${billed.rowsRead}`,
      );
    }

    const world = worldQuads(MINE).length;
    for (const sql of D1_WORLD_INDEXES) {
      await run(`DROP INDEX ${/EXISTS (\w+)/.exec(sql)![1]}`);
    }
    // Until the indexes are built, a match reads the world once at most.
    const before = await readAll(database, false);
    CASES.forEach(([name], i) =>
      assert.ok(before[i]! <= world + 5 * PAGE, `${name} read ${before[i]}`),
    );
    // An isolate can still think they are there: slower, and never wrong.
    await readAll(database, true);

    // While they are being built, no match gets worse.
    for (const sql of D1_WORLD_INDEXES) {
      await run(sql);
      const building = await readAll(database, false);
      CASES.forEach(([name], i) =>
        assert.ok(
          building[i]! <= before[i]! + 1,
          `${name} read ${building[i]} instead of ${before[i]} after ${sql}`,
        ),
      );
    }

    // A count looks up its terms, not the world.
    for (const [pattern, most] of [
      [[n("w1:7"), null, null, null], 10],
      [[null, null, literal("w1 rare 1"), null], 10],
      [[null, null, null, n("small")], 10],
    ] as [Pattern, number][]) {
      const billed = new BilledConnection(database);
      const store = new D1RdfjsStore({ connection: billed, worldId: MINE });
      const [s, p, o, g] = pattern;
      const count = await store.countQuads(s, p, o, g);
      assert.strictEqual(count, expected(pattern).length);
      assert.ok(billed.rowsRead <= most, `read ${billed.rowsRead} rows`);
    }
  } finally {
    await dispose();
  }
});
