import assert from "node:assert/strict";
import { test } from "node:test";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type {
  D1DatabaseLike,
  D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  buildInsertProvenance,
  buildSelectProvenanceChains,
  buildSelectQuadRecords,
} from "@wazootech/worlds-sqlite/sql-core";
import {
  EX,
  fact,
  importOf,
  iri,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const CORRECTIONS = 300;
const UNRELATED = 3000;
const stamp = { recordedAt: "2026-12-02T00:00:00.000Z" };

/** rowsRead runs a statement and returns what D1 bills for, with its result. */
async function rowsRead(
  { database }: TestD1,
  { sql, args }: D1Statement,
): Promise<{ read: number; rows: unknown[] }> {
  const statement = database.prepare(sql).bind(...(args as unknown[]));
  const { results, meta } = (await statement.all()) as unknown as {
    results: unknown[];
    meta: { rows_read: number };
  };
  return { read: meta.rows_read, rows: results };
}

for (const worldId of [undefined, "world-a"]) {
  test(`provenance: reads cost what they return, not the size of the world (${worldId ?? "unscoped"})`, () =>
    withD1(async (substrate) => {
      await openWorld(substrate, { worldId });
      const id = (i: number) => `value-${i}`;
      const chain = Array.from({ length: CORRECTIONS }, (_, i) =>
        i === 0 ? [id(0)] : [id(i), id(i - 1)],
      ) as [string, string?][];
      const unrelated = Array.from({ length: UNRELATED }, (_, i) => [
        `other-${i}`,
        `older-${i}`,
      ]) as [string, string][];
      await substrate.connection.batch([
        ...buildInsertProvenance("write", unrelated, stamp, worldId),
        ...buildInsertProvenance("write", chain, stamp, worldId),
      ]);

      const own = await rowsRead(
        substrate,
        buildSelectQuadRecords([id(CORRECTIONS - 1)], worldId),
      );
      assert.equal(own.rows.length, 1);
      assert.ok(own.read <= 10, `one record read ${own.read} rows`);

      for (const from of [0, CORRECTIONS / 2, CORRECTIONS - 1]) {
        const all = await rowsRead(
          substrate,
          buildSelectProvenanceChains([id(from)], worldId),
        );
        assert.equal(all.rows.length, CORRECTIONS);
        assert.ok(
          all.read <= CORRECTIONS * 20,
          `a chain of ${CORRECTIONS} read ${all.read} rows`,
        );
      }
    }));
}

/** countReads counts the rows that the write batches of a database read. */
function countReads(database: D1DatabaseLike) {
  const state = { read: 0 };
  const counting: D1DatabaseLike = {
    prepare: (sql) => database.prepare(sql),
    exec: (sql) => database.exec(sql),
    batch: async (statements) => {
      const results = (await database.batch(statements)) as {
        meta: { rows_read: number };
      }[];
      for (const { meta } of results) state.read += meta.rows_read;
      return results;
    },
  };
  return { database: counting, state };
}

for (const worldId of [undefined, "world-a"]) {
  test(`provenance: a commit's batch reads what it changes, not the size of the world (${worldId ?? "unscoped"})`, () =>
    withD1(async (substrate) => {
      const { database, state } = countReads(substrate.database);
      const { sdk, store } = await openWorld(substrate, {
        worldId,
        database,
      });
      const colors = (from: string) =>
        Array.from({ length: 500 }, (_, i) =>
          fact("car", "color", `${from}-${i}`),
        );
      await sdk.import(importOf(colors("old")));
      if (worldId) {
        const other = await openWorld(substrate, { worldId: "world-b" });
        await other.sdk.import(importOf(colors("other")));
      }
      const readBy = async (write: () => Promise<unknown>) => {
        state.read = 0;
        await write();
        return state.read;
      };

      const correction = await readBy(() =>
        sdk.sparql({
          query: `PREFIX ex: <${EX}> DELETE { ex:car ex:color "old-7" } INSERT { ex:car ex:color "new" } WHERE {}`,
        }),
      );
      const [write] = await store.list({
        quadId: hashQuad(fact("car", "color", "new")),
      });
      assert.equal(
        write!.supersedesQuadId,
        hashQuad(fact("car", "color", "old-7")),
      );
      assert.ok(correction <= 30, `one correction read ${correction} rows`);

      // All 500 are at one position: comparing each with each would read 250,000.
      const replaced = await readBy(() =>
        sdk.import(importOf(colors("new"), { mode: "replace" })),
      );
      assert.ok(replaced <= 500 * 20, `a replace of 500 read ${replaced} rows`);
    }));
}

test("provenance: history set to false leaves out the chain and keeps the records", () =>
  withD1(async (substrate) => {
    const { sdk } = await openWorld(substrate);
    const { sdk: brief } = await openWorld(substrate, {
      provenance: { enabled: true, history: false },
    });
    const color = (value: string) => fact("car", "color", value);
    await sdk.import(importOf([color("red")]));
    await brief.sparql({
      query: `PREFIX ex: <${EX}> DELETE { ?s ex:color ?o } INSERT { ?s ex:color "blue" } WHERE { ?s ex:color ?o }`,
      provenance: { writer: "agent-1" },
    });

    const subject = iri("car");
    const [full] = (await sdk.provenance({ subject })).results;
    const [short] = (await brief.provenance({ subject })).results;
    assert.equal(full!.history.supersedes.length, 1);
    assert.deepEqual(short!.records, full!.records);
    assert.equal(short!.records[0]!.supersedesQuadId, hashQuad(color("red")));
    assert.deepEqual(short!.history, {
      quadId: hashQuad(color("blue")),
      supersedes: [],
      supersededBy: [],
    });
  }));
