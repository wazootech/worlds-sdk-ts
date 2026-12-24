import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

const { defaultGraph, quad } = DataFactory;
const PAGE = 50;
const P = namedNode("urn:p");
const GRAPHS = [
  defaultGraph(),
  ...["a", "b", "c"].map((g) => namedNode(`urn:${g}`)),
];

/** facts are `count` quads in each graph, all with one predicate. */
const facts = (name: string, count: number, graphs = GRAPHS) =>
  graphs.flatMap((graph) =>
    Array.from({ length: count }, (_, i) =>
      quad(namedNode(`urn:${name}:${i}`), P, literal(`${name} ${i}`), graph),
    ),
  );

const HUB = namedNode("urn:hub");
const PREDICATES = ["b", "a", "d", "c"].map((p) => namedNode(`urn:p:${p}`));

/** links are `count` quads of each predicate that lead to one object. */
const links = (name: string, count: number) =>
  PREDICATES.flatMap((predicate) =>
    Array.from({ length: count }, (_, i) =>
      quad(namedNode(`urn:${name}:${i}`), predicate, HUB, GRAPHS[i % 3]),
    ),
  );

/** reversed are links that come from one subject instead. */
const reversed = (name: string, count: number) =>
  links(name, count).map(({ subject, predicate, graph }) =>
    quad(HUB, predicate, subject as rdfjs.NamedNode, graph),
  );

const key = (q: rdfjs.Quad) =>
  [q.graph, q.subject, q.predicate, q.object].map((t) => t.value).join(" ");

function openStore(database: D1DatabaseLike, worldId: string | undefined) {
  const connection = new D1ConnectionDriver(database, { worldId });
  const schemaBuilder = new D1SchemaBuilder(32, { worldId });
  return new D1RdfjsStore({ worldId, connection, schemaBuilder });
}

async function withStore(
  worldId: string | undefined,
  quads: rdfjs.Quad[],
  run: (store: D1RdfjsStore, database: D1DatabaseLike) => Promise<void>,
): Promise<void> {
  const { database, dispose } = await createTestD1();
  try {
    const store = openStore(database, worldId);
    await store.ensureSchema();
    await store.applyPatch({ insertions: quads, deletions: [] });
    if (worldId) {
      const other = openStore(database, "other");
      await other.applyPatch({ insertions: facts("other", 70), deletions: [] });
    }
    await run(store, database);
  } finally {
    await dispose();
  }
}

type Pattern = [
  subject: rdfjs.Term | null,
  predicate: rdfjs.Term | null,
  object: rdfjs.Term | null,
  graph: rdfjs.Term | null,
];

const PATTERNS: [string, typeof links, Pattern][] = [
  ["predicate", facts, [null, P, null, null]],
  ["predicate and graph", facts, [null, P, null, GRAPHS[1]!]],
  ["graph", facts, [null, null, null, GRAPHS[1]!]],
  ["object", links, [null, null, HUB, null]],
  ["object and graph", links, [null, null, HUB, GRAPHS[1]!]],
  ["object and predicate", links, [null, PREDICATES[0]!, HUB, null]],
  ["subject", reversed, [HUB, null, null, null]],
  ["subject and predicate", reversed, [HUB, PREDICATES[0]!, null, null]],
];

for (const [name, make, pattern] of PATTERNS) {
  for (const [state, worldId, worldIndexed] of [
    ["a database of its own", undefined, false],
    ["no world indexes", "w1", false],
    ["world indexes", "w1", true],
  ] as const) {
    test(`writes between pages lose and repeat nothing (${name}, ${state})`, () =>
      withStore(worldId, make("old", 160), async (store, database) => {
        const connection = new D1ConnectionDriver(database, { worldId });
        connection.worldIndexed = worldIndexed;
        const inPattern = (q: rdfjs.Quad) =>
          [q.subject, q.predicate, q.object, q.graph].every(
            (term, i) => !pattern[i] || term.equals(pattern[i]),
          );
        const isDoomed = (q: rdfjs.Quad) => /old:\d*0\b/.test(key(q));
        const all = make("old", 160);
        const kept = all.filter((q) => inPattern(q) && !isDoomed(q));
        const doomed = all.filter(isDoomed);
        const added = make("new", 12);
        const seen: rdfjs.Quad[] = [];
        for await (const { quad } of matchD1StoredPages(
          connection,
          PAGE,
          worldId,
          ...pattern,
        )) {
          seen.push(quad);
          if (seen.length % (PAGE / 2) !== 0) continue;
          const step = seen.length / (PAGE / 2);
          const part = (list: rdfjs.Quad[], of: number) =>
            list.filter((_, i) => i % 4 === of % 4);
          await store.applyPatch({
            // Quads deleted a step ago come back, some of them already seen.
            insertions: [...part(added, step), ...part(doomed, step - 1)],
            deletions: part(doomed, step),
          });
        }
        const found = new Set(seen.map(key));
        assert.strictEqual(found.size, seen.length, "a quad came twice");
        assert.deepStrictEqual(
          kept.map(key).filter((k) => !found.has(k)),
          [],
        );
        const possible = new Set([...all, ...added].map(key));
        assert.ok(seen.every((q) => possible.has(key(q)) && inPattern(q)));
      }));
  }
}

test("the last quad of a page can be deleted after it was read", () =>
  withStore("w1", facts("old", 40), async (store, database) => {
    const connection = new D1ConnectionDriver(database, { worldId: "w1" });
    connection.worldIndexed = true;
    const seen: rdfjs.Quad[] = [];
    for await (const { quad } of matchD1StoredPages(
      connection,
      10,
      "w1",
      null,
      P,
    )) {
      seen.push(quad);
      if (seen.length % 10 === 0) {
        await store.applyPatch({ insertions: [], deletions: [quad] });
      }
    }
    assert.strictEqual(new Set(seen.map(key)).size, 160);
    assert.strictEqual(seen.length, 160);
  }));

for (const [name, make, pattern] of [PATTERNS[0]!, PATTERNS[3]!]) {
  test(`a page can end at a quad too long to come with its text (${name})`, () =>
    withStore("w1", make("old", 10), async (store, database) => {
      // Every row is over its share of this, so none comes with its text.
      const readBytes = 100;
      let deleted: string | undefined;
      class DeletingConnection extends D1ConnectionDriver {
        public override async execute<Row>(statement: D1Statement) {
          const { args = [], sql } = statement;
          const [list] = args;
          // Just before the last row of the first page is looked up, it goes.
          if (!deleted && sql.includes("json_each")) {
            deleted = (JSON.parse(String(list)) as string[])[0]!;
            await database
              .prepare("DELETE FROM quads WHERE quad_id = ?")
              .bind(deleted)
              .run();
          }
          return await super.execute<Row>(statement);
        }
      }
      const connection = new DeletingConnection(database, { worldId: "w1" });
      connection.worldIndexed = true;
      const seen: string[] = [];
      for await (const { quad } of matchD1StoredPages(
        connection,
        7,
        "w1",
        ...pattern,
        readBytes,
      )) {
        seen.push(key(quad));
      }
      assert.ok(deleted);
      const left = await store.getQuads();
      assert.strictEqual(left.length, 39);
      assert.deepStrictEqual(seen.sort(), left.map(key).sort());
    }));
}

test("a page size that is not a whole number loses no quads", () =>
  withStore("w1", facts("old", 5), async (_, database) => {
    for (const pageSize of [0, 2.5]) {
      for (const worldIndexed of [false, true]) {
        for (const [predicate, object, count] of [
          [P, null, 20],
          [null, literal("old 3"), 4],
          [P, literal("old 3"), 4],
        ] as const) {
          const connection = new D1ConnectionDriver(database);
          connection.worldIndexed = worldIndexed;
          let found = 0;
          for await (const _quad of matchD1StoredPages(
            connection,
            pageSize,
            "w1",
            null,
            predicate,
            object,
          )) {
            found++;
          }
          assert.strictEqual(found, count);
        }
      }
    }
  }));
