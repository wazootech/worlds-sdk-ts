import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { literal, namedNode } from "./d1-rdfjs-store-test-helpers.ts";
import { matchD1Pages } from "./match-d1-pages.ts";
import { D1RdfjsStore } from "./mod.ts";

/** ObservedConnection notes how many rows each query returned. */
class ObservedConnection extends D1ConnectionDriver {
  public readonly rows: number[] = [];
  public beforeRead?: (read: number) => Promise<void>;

  public override async execute<Row>(statement: D1Statement) {
    await this.beforeRead?.(this.rows.length);
    const result = await super.execute<Row>(statement);
    this.rows.push(result.rows.length);
    return result;
  }
}

async function read(
  lengths: number[],
  options: {
    pageSize?: number;
    readBytes?: number;
    prepare?(connection: ObservedConnection, store: D1RdfjsStore): void;
  },
): Promise<{ lengths: number[]; rows: number[] }> {
  const { database, connection, dispose } = await createTestD1();
  try {
    const store = new D1RdfjsStore({ connection });
    await store.ensureSchema();
    lengths.forEach((length, index) =>
      store.addQuad(
        namedNode(`urn:s${String(index).padStart(3, "0")}`),
        namedNode("urn:p"),
        literal("x".repeat(length)),
      ),
    );
    await store.flush();
    const observed = new ObservedConnection(database);
    options.prepare?.(observed, store);
    const found: [string, number][] = [];
    for await (const quad of matchD1Pages(
      observed,
      options.pageSize ?? 10,
      undefined,
      null,
      null,
      null,
      null,
      options.readBytes,
    )) {
      found.push([quad.subject.value, quad.object.value.length]);
    }
    return {
      lengths: found.sort().map(([, length]) => length),
      rows: observed.rows,
    };
  } finally {
    await dispose();
  }
}

test("a quad over the bound is read on its own", async () => {
  const lengths = [5000, 5000, 5000];
  const result = await read(lengths, { readBytes: 1000 });
  assert.deepStrictEqual(result, { lengths, rows: [3, 1, 1, 1] });
});

test("large quads are read together up to the bound", async () => {
  // Subject 8, predicate 5, object 48 and datatype 39 bytes: 100 a quad.
  const lengths = Array.from({ length: 10 }, () => 48);
  const at = await read(lengths, { readBytes: 500 });
  assert.deepStrictEqual(at, { lengths, rows: [10, 5, 5, 0] });
  const under = await read(lengths, { readBytes: 499 });
  assert.deepStrictEqual(under, { lengths, rows: [10, 4, 4, 2, 0] });
});

test("a page whose rows are all as long as they may be is one read", async () => {
  const lengths = Array.from({ length: 10 }, () => 48);
  const at = await read(lengths, { readBytes: 1000 });
  assert.deepStrictEqual(at, { lengths, rows: [10, 0] });
});

test("a page limit below one reads one row a page", async () => {
  const result = await read([1, 1], { pageSize: 0 });
  assert.deepStrictEqual(result, { lengths: [1, 1], rows: [1, 1, 0] });
});

test("a large quad that is deleted while its page is read is left out", async () => {
  const result = await read([5000, 5000, 10], {
    readBytes: 1000,
    prepare: (connection, store) => {
      connection.beforeRead = async (index) => {
        if (index !== 1) return;
        store.removeQuad(
          DataFactory.quad(
            namedNode("urn:s001"),
            namedNode("urn:p"),
            literal("x".repeat(5000)),
          ),
        );
        await store.flush();
      };
    },
  });
  assert.deepStrictEqual(result.lengths, [5000, 10]);
});
