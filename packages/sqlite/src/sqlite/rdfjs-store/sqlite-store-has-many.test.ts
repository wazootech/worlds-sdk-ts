import type * as rdfjs from "@rdfjs/types";
import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { DataFactory } from "@wazootech/sparql-engine";
import {
  collectQuadsFromStream,
  createRdfjsStoreCommitHandler,
} from "@wazootech/worlds-sdk/quad-store";
import { RdfjsQuadStore } from "@wazootech/worlds-sdk/rdfjs";
import {
  type HistoryConformanceSubject,
  type ParityReport,
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (value: string, graph?: string): rdfjs.Quad =>
  quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    literal(value),
    graph ? namedNode(graph) : undefined,
  );

const facts = (count: number, from = 0) =>
  Array.from({ length: count }, (_, i) => fact(`v${from + i}`));

/** openStore opens an empty store and logs the SQL of every SELECT it runs. */
function openStore() {
  const db = createNodeSqliteHandle(":memory:");
  const selects: string[] = [];
  const store = new SqliteStore({
    path: ":memory:",
    db: {
      exec: (sql) => db.exec(sql),
      close: () => db.close(),
      prepare(sql) {
        if (sql.startsWith("SELECT")) selects.push(sql);
        return db.prepare(sql);
      },
    },
  });
  selects.length = 0;
  return { store, selects };
}

test("SqliteStore - an import with provenance on looks its quads up in one pass", async () => {
  const { store, selects } = openStore();
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: { enabled: true },
  });
  const write = (quads: rdfjs.Quad[]) =>
    quadStore.import({ source: { kind: "quads", quads } });
  await write(facts(100));
  assertEquals(selects.length, 1);
  // 1,000 quads, 100 of them stored and 10 repeated: two pages of at most 800.
  await write([...facts(1000), ...facts(10)]);
  assertEquals(selects.length, 3);
  assertEquals((await quadStore.provenanceStore.list()).length, 1000);
  store.close();
});

test("SqliteStore - hasMany answers for each quad in order, by exact term", async () => {
  const { store, selects } = openStore();
  const tagged = (language: string) =>
    quad(namedNode("urn:s"), namedNode("urn:p"), literal("a", language));
  for (const stored of [
    fact("a"),
    fact("nul\u0000", "urn:g"),
    tagged("en"),
    fact("a|b\\"),
  ]) {
    store.addQuad(stored);
  }
  const asked = [
    fact("absent"),
    fact("a"),
    fact("a", "urn:g"),
    fact("nul\u0000", "urn:g"),
    fact("nul", "urn:g"),
    fact("a"),
    tagged("en"),
    tagged("fr"),
    fact("a|b\\"),
  ];
  assertEquals(await store.hasMany(asked), [
    false,
    true,
    false,
    true,
    false,
    true,
    true,
    false,
    true,
  ]);
  assertEquals(selects.length, 1);
  assertEquals(await store.hasMany([]), []);
  assertEquals(selects.length, 1);
  store.close();
  await assertRejects(() => store.hasMany([fact("a")]));
});

test("SqliteStore - hasMany takes more quads than one statement can bind", async () => {
  const { store } = openStore();
  store.addQuad(fact("v8999"));
  const held = await store.hasMany(facts(9000));
  assertEquals(
    held.flatMap((has, i) => (has ? [i] : [])),
    [8999],
  );
  store.close();
});

/** openSubject is an RdfjsQuadStore with provenance on over a SqliteStore, which it adds to `opened`. */
function openSubject(opened: SqliteStore[]): HistoryConformanceSubject {
  const { store } = openStore();
  opened.push(store);
  const write = createRdfjsStoreCommitHandler(store);
  let failNext = false;
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: { enabled: true },
    commit: (patch, context) => {
      if (!failNext) return write(patch, context);
      failNext = false;
      return Promise.reject(new Error("write failed on purpose"));
    },
  });
  return {
    commit: (patch, context) =>
      quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context),
    storedQuads: () => collectQuadsFromStream(store.match()),
    records: () => quadStore.provenanceStore.list(),
    failNextWrite: () => {
      failNext = true;
    },
    startHistory: () => quadStore.startHistory(),
    stopHistory: () => quadStore.stopHistory(),
    stateAt: (request) => quadStore.stateAt(request),
    erase: (quads) => quadStore.erase({ quads }),
  };
}

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("provenance and history suites - RdfjsQuadStore over SqliteStore passes", async () => {
  const opened: SqliteStore[] = [];
  const create = () => openSubject(opened);
  try {
    assertEquals(failures(await runProvenanceConformanceSuite({ create })), []);
    assertEquals(failures(await runHistoryConformanceSuite({ create })), []);
  } finally {
    for (const store of opened) store.close();
  }
});
