import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { buildMatchQuadsPage } from "@/cloudflare/quad-store/d1-quad-page-sql.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1StoredPages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

const { defaultGraph, quad } = DataFactory;
const PAGE = 50;
const SUBJECTS = 300;
const TYPE = namedNode("urn:type");
const COMMON = namedNode("urn:Common");
const BIG = namedNode("urn:big");

/** BilledConnection adds up the rows D1 bills for and counts the queries. */
class BilledConnection extends D1ConnectionDriver {
  public rowsRead = 0;
  public queries = 0;

  public constructor(private readonly billed: D1DatabaseLike) {
    super(billed);
  }

  public override async execute<Row>({ sql, args }: D1Statement) {
    const bound = this.billed.prepare(sql).bind(...(args as unknown[]));
    const { results, meta } = (await bound.all()) as unknown as {
      results: Row[];
      meta: { rows_read: number };
    };
    this.rowsRead += meta.rows_read;
    this.queries++;
    return { rows: results } as Awaited<
      ReturnType<typeof D1ConnectionDriver.prototype.execute<Row>>
    >;
  }
}

/** smallWorld has 300 subjects of five quads each, and one of 120. */
function smallWorld(): rdfjs.Quad[] {
  const subjects = Array.from({ length: SUBJECTS }, (_, i) => {
    const subject = namedNode(`urn:s${i}`);
    return [
      quad(subject, TYPE, COMMON),
      quad(subject, TYPE, COMMON, namedNode("urn:g")),
      ...[0, 1, 2].map((n) =>
        quad(subject, namedNode(`urn:p${n}`), literal(`${i}-${n}`)),
      ),
    ];
  });
  const big = Array.from({ length: 120 }, (_, i) =>
    quad(BIG, namedNode("urn:item"), literal(`item ${i}`)),
  );
  return [...subjects.flat(), ...big];
}

type Pattern = (rdfjs.Term | null)[];

/** pagingCost is what reading the pattern page by page in id order costs. */
async function pagingCost(
  database: D1DatabaseLike,
  worldId: string | undefined,
  [s, p, o, g]: Pattern,
): Promise<number> {
  const connection = new BilledConnection(database);
  const pattern = { subject: s!, predicate: p!, object: o!, graph: g! };
  let afterQuadId: string | undefined;
  for (;;) {
    const page = { afterQuadId, limit: PAGE, maxRowBytes: 10_000 };
    const { rows } = await connection.execute<{ id: string }>(
      buildMatchQuadsPage(pattern, page, worldId),
    );
    if (rows.length < PAGE) return connection.rowsRead;
    afterQuadId = rows[rows.length - 1]!.id;
  }
}

async function withWorlds(
  worldIds: (string | undefined)[],
  run: (
    read: (
      worldId: string | undefined,
      pattern: Pattern,
    ) => Promise<{ ids: string[]; rowsRead: number; queries: number }>,
    database: D1DatabaseLike,
  ) => Promise<void>,
): Promise<void> {
  const { database, dispose } = await createTestD1();
  try {
    for (const worldId of worldIds) {
      const store = new D1RdfjsStore({
        worldId,
        connection: new D1ConnectionDriver(database, { worldId }),
        schemaBuilder: new D1SchemaBuilder(32, { worldId }),
      });
      await store.ensureSchema();
      await store.applyPatch({ insertions: smallWorld(), deletions: [] });
    }
    await run(async (worldId, [s, p, o, g]) => {
      const connection = new BilledConnection(database);
      const ids: string[] = [];
      for await (const { quadId } of matchD1StoredPages(
        connection,
        PAGE,
        worldId,
        s,
        p,
        o,
        g,
      )) {
        ids.push(quadId);
      }
      return {
        ids,
        rowsRead: connection.rowsRead,
        queries: connection.queries,
      };
    }, database);
  } finally {
    await dispose();
  }
}

for (const worldId of [undefined, "w1"]) {
  const name = worldId ?? "unscoped";

  test(`a small match costs what it returns, not the world (${name})`, () =>
    withWorlds([worldId], async (read) => {
      const cases: [Pattern, number][] = [
        [[namedNode("urn:s7"), null, null, null], 5],
        [[namedNode("urn:s7"), TYPE, null, null], 2],
        // SPARQL always names the graph, and most quads are in the default one.
        [[namedNode("urn:s7"), null, null, defaultGraph()], 4],
        [[namedNode("urn:s7"), TYPE, null, defaultGraph()], 1],
        [[null, null, literal("7-1"), defaultGraph()], 1],
        [[null, namedNode("urn:p1"), literal("7-1"), defaultGraph()], 1],
        [[null, null, literal("7-1"), null], 1],
        [[namedNode("urn:s7"), TYPE, COMMON, namedNode("urn:g")], 1],
        [[namedNode("urn:none"), null, null, null], 0],
      ];
      for (const [pattern, matches] of cases) {
        const { ids, rowsRead, queries } = await read(worldId, pattern);
        assert.strictEqual(ids.length, matches);
        assert.deepStrictEqual(ids, [...ids].sort());
        assert.strictEqual(queries, 1);
        assert.ok(rowsRead <= 5 * matches + 5, `read ${rowsRead} rows`);
      }
    }));

  test(`a large match is whole and adds at most a page of work (${name})`, () =>
    withWorlds([worldId], async (read, database) => {
      for (const [pattern, matches] of [
        [[BIG, null, null, null], 120],
        [[null, TYPE, COMMON, null], 2 * SUBJECTS],
        [[null, TYPE, COMMON, defaultGraph()], SUBJECTS],
      ] as [Pattern, number][]) {
        const { ids, rowsRead } = await read(worldId, pattern);
        assert.strictEqual(new Set(ids).size, matches);
        assert.deepStrictEqual(ids, [...ids].sort());
        const paging = await pagingCost(database, worldId, pattern);
        assert.ok(rowsRead <= paging + 5 * PAGE, `${rowsRead} for ${paging}`);
      }
    }));
}

test("terms that other worlds share do not read those worlds", () =>
  withWorlds(["w1", "w2", "w3", "w4"], async (read) => {
    const one = await read("w2", [namedNode("urn:s7"), null, null, null]);
    assert.strictEqual(one.ids.length, 5);
    assert.ok(one.rowsRead <= 4 * 5 * 5, `read ${one.rowsRead} rows`);

    const none = await read("w5", [null, null, COMMON, null]);
    assert.deepStrictEqual(none.ids, []);
    assert.ok(none.rowsRead <= 5 * PAGE, `read ${none.rowsRead} rows`);
  }));
