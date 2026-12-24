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
import {
  BilledConnection,
  pagingCost,
} from "./billed-connection-test-helper.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

const { defaultGraph, quad } = DataFactory;
const PAGE = 200;
/** FIRST is the most rows that finding one quad of a graph may read. */
const FIRST = 510;
/** SECOND is the most rows the second look adds, in a database worlds share. */
const SECOND = 5 * PAGE + 10;
const PREDICATE = namedNode("urn:p");
const MISSING = namedNode("urn:missing");
const SMALL = namedNode("urn:small");
const MIDDLE = namedNode("urn:middle");
const LARGE = namedNode("urn:large");
const RARE = namedNode("urn:rare");
const POPULAR = namedNode("urn:popular");
const REST = 1500;

/** facts are quads of one graph whose subjects name the world. */
function facts(world: string, graph: rdfjs.Quad_Graph, count: number) {
  return Array.from({ length: count }, (_, i) =>
    quad(namedNode(`urn:${world}:${i}`), PREDICATE, literal(`${i}`), graph),
  );
}

const worldQuads = (world: string) => [
  ...facts(world, defaultGraph(), REST),
  ...facts(world, SMALL, 5),
  ...facts(world, MIDDLE, 150),
  ...facts(world, LARGE, 700),
];

interface World {
  id: string | undefined;
  quads: rdfjs.Quad[];
}

function openStore(database: D1DatabaseLike, worldId: string | undefined) {
  return new D1RdfjsStore({
    worldId,
    connection: new D1ConnectionDriver(database, { worldId }),
    schemaBuilder: new D1SchemaBuilder(32, { worldId }),
  });
}

async function withWorlds(
  worlds: World[],
  run: (database: D1DatabaseLike) => Promise<void>,
): Promise<void> {
  const { database, dispose } = await createTestD1();
  try {
    for (const { id, quads } of worlds) {
      const store = openStore(database, id);
      await store.ensureSchema();
      await store.applyPatch({ insertions: quads, deletions: [] });
    }
    await run(database);
  } finally {
    await dispose();
  }
}

/** readGraph reads up to `stopAfter` quads of a graph, and says what D1 billed. */
async function readGraph(
  database: D1DatabaseLike,
  worldId: string | undefined,
  graph: rdfjs.Term,
  stopAfter = Infinity,
  predicate: rdfjs.Term | null = null,
) {
  const billed = new BilledConnection(database);
  const pages = matchD1StoredPages(
    billed,
    PAGE,
    worldId,
    null,
    predicate,
    null,
    graph,
  );
  const quads: rdfjs.Quad[] = [];
  for await (const { quad } of pages) {
    quads.push(quad);
    if (quads.length >= stopAfter) break;
  }
  return { quads, rowsRead: billed.rowsRead, queries: billed.queries };
}

const keys = (quads: rdfjs.Quad[]) =>
  quads
    .map((q) => `${q.subject.value} ${q.object.value} ${q.graph.value}`)
    .sort();

for (const worldId of [undefined, "w1"]) {
  const name = worldId ?? "unscoped";
  const world = { id: worldId, quads: worldQuads("w1") };

  test(`finding one quad of a graph reads a few rows (${name})`, () =>
    withWorlds([world], async (database) => {
      for (const predicate of [null, PREDICATE]) {
        for (const [graph, found, most] of [
          [MISSING, 0, 5],
          [SMALL, 1, 25],
          [MIDDLE, 1, FIRST],
          [LARGE, 1, FIRST],
          [defaultGraph(), 1, FIRST],
        ] as const) {
          const read = await readGraph(database, worldId, graph, 1, predicate);
          assert.strictEqual(read.quads.length, found);
          assert.strictEqual(read.queries, 1);
          assert.ok(
            read.rowsRead <= most,
            `${graph.value}: ${read.rowsRead} rows`,
          );
        }
      }
    }));

  test(`a whole graph has each quad once (${name})`, () =>
    withWorlds([world], async (database) => {
      const looks = worldId ? FIRST + SECOND : FIRST;
      for (const [graph, count] of [
        [MISSING, 0],
        [SMALL, 5],
        [MIDDLE, 150],
        [LARGE, 700],
        [defaultGraph(), REST],
      ] as const) {
        const { quads, rowsRead } = await readGraph(database, worldId, graph);
        assert.deepStrictEqual(
          keys(quads),
          keys(facts("w1", graph, count)),
          graph.value,
        );
        const pattern = [null, null, null, graph];
        const paging = await pagingCost(database, worldId, pattern, PAGE);
        const most = count < 100 ? 5 * count + 5 : paging + looks;
        assert.ok(rowsRead <= most, `${graph.value}: ${rowsRead} rows`);
      }
    }));

  test(`quads added and deleted between pages keep the rest whole (${name})`, () =>
    withWorlds([world], async (database) => {
      const store = openStore(database, worldId);
      const all = facts("w1", LARGE, 700);
      const deleted = all.filter((_, i) => i % 10 === 0);
      const added = facts("new", LARGE, 60);
      const seen: rdfjs.Quad[] = [];
      for await (const { quad } of matchD1StoredPages(
        new D1ConnectionDriver(database),
        PAGE,
        worldId,
        null,
        null,
        null,
        LARGE,
      )) {
        seen.push(quad);
        // While the looks and the pages are being read.
        const step = [50, 150, 350, 550].indexOf(seen.length);
        if (step < 0) continue;
        const part = <T>(list: T[]) => list.filter((_, i) => i % 4 === step);
        await store.applyPatch({
          // Quads deleted a step ago come back, some of them already yielded.
          insertions: [
            ...part(added),
            ...deleted.filter((_, i) => i % 4 === step - 1),
          ],
          deletions: part(deleted),
        });
      }
      const found = keys(seen);
      assert.strictEqual(new Set(found).size, found.length);
      const possible = new Set(keys([...all, ...added]));
      assert.ok(found.every((key) => possible.has(key)));
      const stable = keys(all.filter((_, i) => i % 10 !== 0));
      const foundSet = new Set(found);
      assert.deepStrictEqual(
        stable.filter((key) => !foundSet.has(key)),
        [],
      );
    }));
}

test("a page size that is not a whole number loses no quads", () =>
  withWorlds([{ id: "w1", quads: worldQuads("w1") }], async (database) => {
    for (const pageSize of [0, 2.5]) {
      for (const pattern of [
        [null, null, null, SMALL],
        [null, null, literal("3"), SMALL],
      ]) {
        const [s, p, o, g] = pattern;
        const quads: rdfjs.Quad[] = [];
        for await (const { quad } of matchD1StoredPages(
          new D1ConnectionDriver(database),
          pageSize,
          "w1",
          s,
          p,
          o,
          g,
        )) {
          quads.push(quad);
        }
        assert.strictEqual(quads.length, o ? 1 : 5);
      }
    }
  }));

test("a match stream destroyed at its first quad makes one small query", () =>
  withWorlds([{ id: "w1", quads: worldQuads("w1") }], async (database) => {
    const billed = new BilledConnection(database);
    const store = new D1RdfjsStore({ connection: billed, worldId: "w1" });
    await new Promise<void>((resolve, reject) => {
      const stream = store.match(null, null, null, LARGE);
      stream.on("error", reject);
      stream.on("data", () => {
        stream.destroy();
        resolve();
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(billed.queries, 1);
    assert.ok(billed.rowsRead <= FIRST, `read ${billed.rowsRead} rows`);
  }));

test("a graph name that other worlds use heavily costs no more than this world", () =>
  withWorlds(
    ["w1", "w2", "w3"].map((id) => ({
      id,
      quads: [
        ...facts(id, defaultGraph(), 300),
        ...(id === "w2" ? facts(id, RARE, 5) : facts(id, RARE, 60)),
        ...(id === "w2" ? [] : facts(id, POPULAR, 600)),
        ...facts(id, LARGE, 300),
      ],
    })),
    async (database) => {
      const mine = await readGraph(database, "w2", LARGE);
      assert.deepStrictEqual(keys(mine.quads), keys(facts("w2", LARGE, 300)));

      // 125 rows of the name in all worlds: the second look settles it.
      const rare = await readGraph(database, "w2", RARE);
      assert.deepStrictEqual(keys(rare.quads), keys(facts("w2", RARE, 5)));
      assert.strictEqual(rare.queries, 2);
      assert.ok(rare.rowsRead <= FIRST + SECOND, `read ${rare.rowsRead} rows`);

      // 1,200 rows of the name elsewhere, and no index holds the world with the
      // graph: only reading this world's 605 rows can settle it.
      const popular = await readGraph(database, "w2", POPULAR);
      assert.deepStrictEqual(popular.quads, []);
      assert.ok(
        popular.rowsRead <= 605 + FIRST + SECOND,
        `read ${popular.rowsRead} rows`,
      );
    },
  ));
