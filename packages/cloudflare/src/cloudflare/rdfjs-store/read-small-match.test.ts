import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { BilledConnection } from "./billed-connection-test-helper.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

const { defaultGraph, quad } = DataFactory;
const PAGE = 1000;
const DEFAULT = defaultGraph();
const n = (name: string) => namedNode(`urn:${name}`);

type Pattern = (rdfjs.Term | null)[];

/** Rows are quads to store in the worlds from `from` until `until`. */
interface Rows {
  from: number;
  until: number;
  quads: rdfjs.Quad[];
  /** quadId replaces the id that the quad has as a hash. */
  quadId?: string;
}

/** insert stores plain quads without a store, which is faster for many worlds. */
async function insert(
  database: D1DatabaseLike,
  { from, until, quads, quadId }: Rows,
): Promise<void> {
  const rows = quads.map((q) => {
    const language = q.object.termType === "Literal" ? q.object.language : "";
    return [
      quadId ?? hashQuad(q),
      q.subject.value,
      q.predicate.value,
      q.object.value,
      q.object.termType,
      q.graph.value,
      q.graph.termType,
      language || null,
    ];
  });
  await database
    .prepare(
      `WITH RECURSIVE worlds(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i + 1 FROM worlds WHERE i < ?)
      INSERT INTO quads(quad_id, s, p, o, o_type, g, g_type, o_lang, s_type, world_id)
      SELECT value->>0, value->>1, value->>2, value->>3, value->>4, value->>5, value->>6, value->>7, 'NamedNode', 'w' || i
      FROM worlds CROSS JOIN json_each(?)`,
    )
    .bind(from, until - 1, JSON.stringify(rows))
    .run();
}

async function withDatabase(
  indexed: boolean,
  run: (database: D1DatabaseLike) => Promise<void>,
): Promise<void> {
  const { database, dispose } = await createTestD1();
  try {
    const schema = new D1SchemaBuilder(32, { worldId: "w0" });
    const left = new Set(indexed ? [] : schema.buildWorldIndexes());
    for (const sql of [...schema.buildTables(), ...schema.buildIndexes()]) {
      if (!left.has(sql)) await database.prepare(sql).run();
    }
    await run(database);
  } finally {
    await dispose();
  }
}

/** read matches the pattern in world w0, and says what D1 billed. */
async function read(
  database: D1DatabaseLike,
  [s, p, o, g]: Pattern,
  indexed: boolean,
) {
  const billed = new BilledConnection(database, indexed);
  const found: string[] = [];
  for await (const { quadId } of matchD1StoredPages(
    billed,
    PAGE,
    "w0",
    s,
    p,
    o,
    g,
  )) {
    found.push(quadId);
  }
  return { found, rowsRead: billed.rowsRead };
}

const TYPE = n("type");
const CLASS = n("Class");
/** TEMPLATE is what worlds made from one template have in common. */
const TEMPLATE = Array.from({ length: 20 }, (_, i) =>
  quad(n(`C${i}`), TYPE, CLASS, DEFAULT),
);
const FACT = TEMPLATE[0]!;

for (const worlds of [200, 1200]) {
  test(`a fact that ${worlds} worlds share is found without reading theirs`, () =>
    withDatabase(true, async (database) => {
      await insert(database, { from: 0, until: worlds, quads: TEMPLATE });
      const id = [hashQuad(FACT)];
      for (const [pattern, most] of [
        [[FACT.subject, TYPE, CLASS, DEFAULT], 1],
        [[FACT.subject, TYPE, CLASS, null], 10],
        [[FACT.subject, null, CLASS, null], 10],
        [[FACT.subject, null, CLASS, DEFAULT], 10],
      ] as [Pattern, number][]) {
        const { found, rowsRead } = await read(database, pattern, true);
        assert.deepStrictEqual(found, id);
        assert.ok(rowsRead <= most, `read ${rowsRead} rows`);

        const connection = new BilledConnection(database, true);
        const store = new D1RdfjsStore({ connection, worldId: "w0" });
        const [s, p, o, g] = pattern;
        assert.strictEqual(await store.countQuads(s, p, o, g), 1);
        assert.ok(connection.rowsRead <= most, `${connection.rowsRead} rows`);
      }
    }));
}

test("a whole quad is one row without the world indexes too", () =>
  withDatabase(false, async (database) => {
    await insert(database, { from: 0, until: 200, quads: TEMPLATE });
    const whole = [FACT.subject, TYPE, CLASS, DEFAULT];
    const { found, rowsRead } = await read(database, whole, false);
    assert.deepStrictEqual(found, [hashQuad(FACT)]);
    assert.strictEqual(rowsRead, 1);
  }));

for (const indexed of [true, false]) {
  const name = indexed ? "with" : "without";

  test(`a quad under another id is still found (${name} the indexes)`, () =>
    withDatabase(indexed, async (database) => {
      const old = { quads: [FACT], quadId: "older-id" };
      await insert(database, { from: 0, until: 1, ...old });
      const whole = [FACT.subject, TYPE, CLASS, DEFAULT];
      const { found } = await read(database, whole, indexed);
      assert.deepStrictEqual(found, ["older-id"]);
    }));

  test(`a row that lost its text direction matches as a plain one (${name} the indexes)`, () =>
    withDatabase(indexed, async (database) => {
      const text = (direction?: "rtl") =>
        DataFactory.literal("a", { language: "ar", direction });
      const facts = [text(), text("rtl")].map((o) => quad(n("s"), n("p"), o));
      // The insert leaves the direction out, as before it had a column.
      await insert(database, { from: 0, until: 1, quads: facts });
      const plain = [n("s"), n("p"), text(), DEFAULT];
      const { found } = await read(database, plain, indexed);
      assert.deepStrictEqual(found, facts.map(hashQuad).sort());
      const rtl = [n("s"), n("p"), text("rtl"), DEFAULT];
      assert.deepStrictEqual((await read(database, rtl, indexed)).found, []);
    }));

  test(`what cannot be a quad matches nothing (${name} the indexes)`, () =>
    withDatabase(indexed, async (database) => {
      await insert(database, { from: 0, until: 1, quads: TEMPLATE });
      for (const subject of [literal("C0"), DataFactory.variable("s")]) {
        const pattern = [subject, TYPE, CLASS, DEFAULT];
        assert.deepStrictEqual(
          (await read(database, pattern, indexed)).found,
          [],
        );
      }
    }));
}

test("a subject or object of thousands of quads does not hide a small part", () =>
  withDatabase(true, async (database) => {
    const many = Array.from({ length: 3000 }, (_, i) => i);
    const hub = n("hub");
    const small = [n("s1"), n("s2")].map((s) => quad(s, TYPE, hub, n("small")));
    const pair = quad(hub, n("zz"), hub, DEFAULT);
    await insert(database, {
      from: 0,
      until: 1,
      quads: [
        ...many.map((i) => quad(hub, n("p"), literal(`${i}`), n("big"))),
        ...many.map((i) => quad(n(`x${i}`), TYPE, hub, n("big"))),
        quad(hub, n("p"), literal("only"), n("small")),
        ...small,
        pair,
      ],
    });
    // The pair is in more worlds than any look reads.
    await insert(database, { from: 1, until: 1500, quads: [pair] });
    const only = [hashQuad(quad(hub, n("p"), literal("only"), n("small")))];
    for (const [pattern, ids, most] of [
      [[hub, null, null, n("small")], only, 210],
      [[hub, n("p"), null, n("small")], only, 210],
      [[null, null, hub, n("small")], small.map(hashQuad).sort(), 210],
      [[null, TYPE, hub, n("none")], [], 210],
      // Every look ends at its limit, so this reads the subject page by page.
      [[hub, null, hub, null], [hashQuad(pair)], 8000],
      [[hub, null, hub, DEFAULT], [hashQuad(pair)], 8000],
      [[hub, pair.predicate, hub, null], [hashQuad(pair)], 20],
    ] as [Pattern, string[], number][]) {
      const { found, rowsRead } = await read(database, pattern, true);
      assert.deepStrictEqual(found, ids);
      assert.ok(rowsRead <= most, `read ${rowsRead} rows, not ${most}`);
    }
  }));
