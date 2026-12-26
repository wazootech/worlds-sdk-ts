import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1SchemaBuilder } from "@/cloudflare/schema/d1-schema-builder.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { D1RdfjsStore } from "./mod.ts";

const MEGABYTE = 1_000_000;
const PREDICATE = namedNode("urn:p");

/** Read is what one query returned: its rows, their text, and D1's own count. */
interface Read {
  rows: number;
  bytes: number;
  rowsRead: number;
}

function textBytes(rows: Record<string, unknown>[]): number {
  return rows.reduce(
    (sum, row) => sum + Buffer.byteLength(Object.values(row).join("")),
    0,
  );
}

/** recording notes each query that returns rows. */
function recording(database: D1DatabaseLike, reads: Read[]): D1DatabaseLike {
  const wrap = (statement: D1PreparedStatementLike): D1PreparedStatementLike =>
    ({
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      first: () => statement.first(),
      run: () => statement.run(),
      all: async () => {
        const result = (await statement.all()) as {
          results: Record<string, unknown>[];
          meta: { rows_read: number };
        };
        reads.push({
          rows: result.results.length,
          bytes: textBytes(result.results),
          rowsRead: result.meta.rows_read,
        });
        return result;
      },
    }) as D1PreparedStatementLike;
  return {
    prepare: (sql) => wrap(database.prepare(sql)),
    batch: (statements) => database.batch(statements),
    exec: (sql) => database.exec(sql),
  };
}

async function withStore(
  options: { matchPageSize?: number; worldId?: string },
  texts: string[],
  run: (store: D1RdfjsStore, reads: Read[]) => Promise<void>,
): Promise<void> {
  const { database, dispose } = await createTestD1();
  try {
    const reads: Read[] = [];
    const scope = { worldId: options.worldId };
    const open = (source: D1DatabaseLike) =>
      new D1RdfjsStore({
        ...options,
        connection: new D1ConnectionDriver(source, scope),
        schemaBuilder: new D1SchemaBuilder(32, scope),
      });
    const writer = open(database);
    await writer.ensureSchema();
    for (let from = 0; from < texts.length; from += 20) {
      const batch = texts.slice(from, from + 20);
      await writer.applyPatch({
        insertions: batch.map((text, index) => quadOf(text, from + index)),
        deletions: [],
      });
    }
    const store = open(recording(database, reads));
    await run(store, reads);
  } finally {
    await dispose();
  }
}

const quadOf = (text: string, index: number) =>
  DataFactory.quad(namedNode(`urn:s${index}`), PREDICATE, literal(text));

const valuesOf = (quads: rdfjs.Quad[]) =>
  quads.map((quad) => `${quad.subject.value} ${quad.object.value}`).sort();

const expected = (texts: string[]) =>
  texts.map((text, index) => `urn:s${index} ${text}`).sort();

for (const worldId of [undefined, "w1"]) {
  test(`match bounds what one query returns (world ${worldId})`, async () => {
    const texts = Array.from({ length: 24 }, (_, index) =>
      `${index} `.padEnd(500_000, "x"),
    );
    await withStore({ worldId }, texts, async (store, reads) => {
      const quads = await collectQuadsFromStream(store.match(null, PREDICATE));
      assert.deepStrictEqual(valuesOf(quads), expected(texts));
      for (const read of reads) assert.ok(read.bytes <= 4.1 * MEGABYTE);
      // 24 rows without their text, then 12 MB in four reads.
      assert.deepStrictEqual(
        reads.map((read) => read.rows),
        [24, 7, 7, 7, 3],
      );
    });
  });
}

test("match keeps the order and every row when sizes are mixed", async () => {
  const texts = Array.from({ length: 60 }, (_, index) =>
    index % 3 === 0 ? `${index}${"é漢😀".repeat(40_000)}` : `${index}`,
  );
  await withStore({ matchPageSize: 50 }, texts, async (store, reads) => {
    const quads = await collectQuadsFromStream(store.match());
    assert.deepStrictEqual(valuesOf(quads), expected(texts));
    for (const read of reads) assert.ok(read.bytes <= 4.1 * MEGABYTE);
    const ids = await collectQuadsFromStream(store.match());
    assert.deepStrictEqual(
      ids.map((quad) => quad.subject.value),
      quads.map((quad) => quad.subject.value),
    );
  });
});

test("match reads small facts with one query a page", async () => {
  const texts = Array.from({ length: 250 }, (_, index) => `fact ${index}`);
  await withStore({ matchPageSize: 100 }, texts, async (store, reads) => {
    const quads = await collectQuadsFromStream(store.match(null, PREDICATE));
    assert.deepStrictEqual(valuesOf(quads), expected(texts));
    assert.deepStrictEqual(
      reads.map((read) => read.rows),
      [100, 100, 50],
    );
  });
});

for (const error of [undefined, new Error("stop")]) {
  test(`a destroyed stream reads no more (${error})`, async () => {
    const texts = Array.from({ length: 8 }, (_, index) =>
      `${index} `.padEnd(1_500_000, "x"),
    );
    await withStore({ matchPageSize: 4 }, texts, async (store, reads) => {
      // The first row, the last row of a read, and the last row of a page.
      for (const stopAfter of [1, 2, 4]) {
        reads.length = 0;
        let seen = 0;
        let readsWhenStopped = 0;
        await new Promise<void>((resolve) => {
          const stream = store.match(null, PREDICATE);
          stream.on("error", () => {});
          stream.on("data", () => {
            if (++seen !== stopAfter) return;
            readsWhenStopped = reads.length;
            stream.destroy(error);
            resolve();
          });
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepStrictEqual(seen, stopAfter);
        assert.deepStrictEqual(reads.length, readsWhenStopped);
      }
    });
  });
}

test("match reads no further page while its stream is paused", async () => {
  const texts = Array.from({ length: 250 }, (_, index) => `fact ${index}`);
  await withStore({ matchPageSize: 100 }, texts, async (store, reads) => {
    const stream = store.match(null, PREDICATE);
    const quads: rdfjs.Quad[] = [];
    const paused = new Promise<void>((resolve) => {
      stream.on("data", (quad: rdfjs.Quad) => {
        quads.push(quad);
        if (quads.length === 100) {
          stream.pause();
          resolve();
        }
      });
    });
    const ended = new Promise<void>((resolve) => stream.on("end", resolve));
    await paused;
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(reads.length, 1);
    stream.resume();
    await ended;
    assert.equal(reads.length, 3);
    assert.deepStrictEqual(valuesOf(quads), expected(texts));
  });
});
