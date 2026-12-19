// Commits that land while stateAt reads, at fixed points and without timers.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import { initializeSqliteSchema } from "@/sqlite/initialize-sqlite-schema.ts";
import { SqliteQuadStore } from "@/sqlite/quad-store/mod.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/mod.ts";
import { SqliteSchemaBuilder } from "@/sqlite/schema/sqlite-schema-builder.ts";
import { SqliteConnectionDriver } from "@/sqlite/sqlite-connection-driver.ts";
import {
  keywordOnlySearchQueryBuilder as searchQueryBuilder,
  testVectorDimensions,
} from "@/sqlite/sqlite-test-fixtures.ts";
import { createSqliteProvenance } from "./sqlite-provenance.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (value: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(value));

const inHours = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

const values = (quads: rdfjs.Quad[]) => quads.map((q) => q.object.value);

/** PAGE_SIZE is small, so a few facts fill more than one page. */
const PAGE_SIZE = 20;

type Facts = AsyncIterable<rdfjs.Quad> | Iterable<rdfjs.Quad>;

/** Reading passes the facts on, and may commit while it does. */
type Reading = (facts: Facts) => AsyncIterable<rdfjs.Quad>;

/** openWorld opens an empty database whose history reads the facts through `readWhile`. */
async function openWorld() {
  const db = createNodeSqliteHandle(":memory:");
  const store = new SqliteStore({
    path: ":memory:",
    db,
    matchPageSize: PAGE_SIZE,
  });
  const connection = new SqliteConnectionDriver(db);
  const schema = new SqliteSchemaBuilder(testVectorDimensions, {
    vectorSupported: false,
  });
  await initializeSqliteSchema(connection, schema, true);
  const quadStore = new SqliteQuadStore({
    connection,
    store,
    searchQueryBuilder,
    provenance: { enabled: true },
  });
  const commit = async (
    add: string[],
    remove: string[],
    recordedAt?: string,
  ) => {
    await quadStore
      .createTransaction()
      .removeQuads(remove.map(fact))
      .addQuads(add.map(fact))
      .commit();
    if (recordedAt === undefined) return;
    // Commits stamp their own time, so a test moves it instead of waiting.
    await connection.execute({
      sql: "UPDATE provenance SET recorded_at = ? WHERE commit_id = (SELECT commit_id FROM provenance ORDER BY record_id DESC LIMIT 1)",
      args: [recordedAt],
    });
  };
  // The store's own page reader, which asks for a page only when it is needed.
  const everything = {
    subject: null,
    predicate: null,
    object: null,
    graph: null,
  };
  let reading: Reading | undefined;
  const racing = {
    match: () =>
      Readable.from(
        reading!(store["iterateQuads"](everything)),
      ) as unknown as rdfjs.Stream<rdfjs.Quad>,
  };
  const { history } = createSqliteProvenance({
    connection,
    store: racing,
    searchQueryBuilder,
  });
  return {
    commit,
    history,
    stored: () => collectQuadsFromStream(store.match()),
    readWhile: (next: Reading) => (reading = next),
  };
}

/** stateAfterReading is the state at `at` when two commits land after the facts are read and before the records are. */
async function stateAfterReading(at: string): Promise<string[]> {
  const { commit, readWhile, history } = await openWorld();
  await commit(["old"], []);
  readWhile(async function* (facts) {
    yield* facts;
    await commit(["new"], ["old"], inHours(1));
    await commit(["old"], [], inHours(3));
  });
  await history.startHistory();
  return values((await history.stateAt({ at })).quads);
}

test("sqlite history: commits that land after the facts are read change nothing", async () => {
  assert.deepStrictEqual(await stateAfterReading(inHours(2)), ["old"]);
});

test("sqlite history: a time before the commits that land during the read is right too", async () => {
  assert.deepStrictEqual(await stateAfterReading(inHours(0.5)), ["old"]);
});

test("sqlite history: a commit that lands between two pages of facts changes nothing", async () => {
  const { commit, readWhile, history, stored } = await openWorld();
  const all = Array.from({ length: PAGE_SIZE * 2 }, (_, i) => `v${i}`);
  await commit(all, []);
  const order = values(await stored());
  const [first, last] = [order[0]!, order.at(-1)!];
  await commit([], [first]);
  readWhile(async function* (facts) {
    let read = 0;
    for await (const q of facts) {
      // One commit puts back a fact from the page already read and removes one still to come.
      if (read++ === 0) await commit([first], [last], inHours(1));
      yield q;
    }
  });
  await history.startHistory();
  const { quads } = await history.stateAt({ at: inHours(2) });
  assert.deepStrictEqual(values(quads).sort(), order.slice(1).sort());
});
