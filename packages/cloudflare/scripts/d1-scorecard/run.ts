/// <reference types="bun-types/test" />
import assert from "node:assert/strict";
import { expect, test } from "bun:test";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { BilledConnection } from "@/cloudflare/rdfjs-store/billed-connection-test-helper.ts";
import { fixture, type Layout } from "./fixture.ts";
import { reads } from "./reads.ts";

async function measure(layout: Layout) {
  const costs = new Map<string, string>();
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database);
    const store = await fixture(connection, layout);
    await reads(store, async (name, expected, run) => {
      connection.queries = connection.rowsRead = 0;
      assert.equal(await run(), expected, `${layout} / ${name}`);
      assert.ok(
        Number.isSafeInteger(connection.rowsRead),
        "Missing D1 rows_read",
      );
      costs.set(name, `${connection.queries}/${connection.rowsRead}`);
    });
    return costs;
  } finally {
    await d1.dispose();
  }
}

test("D1 queries and rows read for each layout", async () => {
  const standalone = await measure("standalone");
  const shared = await measure("shared");
  const indexed = await measure("indexed");
  const costs = Array.from(
    standalone,
    ([name, single]) =>
      `${name}: ${single} ${shared.get(name)} ${indexed.get(name)}`,
  );
  // Each pair is queries/rows_read, in standalone, shared and indexed order.
  expect(costs).toMatchInlineSnapshot(`
    [
      "subject: 1/36 1/64 1/8",
      "predicate: 2/3003 2/42304 2/1002",
      "object: 1/101 1/101 1/21",
      "predicate + object: 1/101 1/101 1/21",
      "missing: 1/3 1/3 1/0",
      "graph: 4/18001 4/42304 4/3001",
      "page 999: 1/1999 1/42304 1/1000",
      "page 1000: 2/3003 2/42304 2/1002",
      "page 1001: 2/3006 2/42304 2/1003",
      "uniform whole: 25/900001 25/42304 25/24025",
      "uniform matchAny: 40/48160 26/43706 40/24100",
      "uneven whole: 2/4202 2/42304 2/1302",
      "uneven matchAny: 3/3204 4/45203 3/1901",
      "sparse whole: 4/18028 4/42304 4/3007",
      "sparse matchAny: 7/8957 5/44194 7/5679",
      "join: 3/2108 3/9055 3/1044",
      "team names: 3/2182 3/1201 3/1101",
      "one type: 3/22003 3/47304 2/1001",
      "exists, one type: 43/42303 43/42304 2/1001",
      "exists, two types: 43/42303 43/42304 4/2002",
      "exists: 43/42303 43/42304 16/8008",
      "empty graph pattern: 1/6000 1/3000 1/1000",
      "named graph: 2/3006 2/42304 2/1002",
      "path: 11/63 11/103 11/20",
      "limit: 9/108010 9/42304 9/8001",
    ]
  `);
}, 120_000);
