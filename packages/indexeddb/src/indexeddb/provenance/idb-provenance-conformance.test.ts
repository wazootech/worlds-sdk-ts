import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine";
import {
  type HistoryConformanceSubject,
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import {
  HISTORY_OFF_MESSAGE,
  PROVENANCE_OFF_MESSAGE,
} from "@wazootech/worlds-sdk/quad-store";
import { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { IdbChunkStore } from "@/indexeddb/search-index/idb-chunk-store.ts";
import { createProjectingCommit } from "@/indexeddb/search-index/idb-projecting-commit.ts";
import { toQuadRow } from "@/indexeddb/rdfjs-store/quad-record.ts";
import { createIndexeddbWorldsSdk } from "@/indexeddb/sdk/create-indexeddb-sdk.ts";
import { createIdbQuadStore } from "./create-idb-quad-store.ts";

const { namedNode, literal, quad } = DataFactory;

/** failNextRecordAdd makes the next provenance record write throw once, after the quad writes of its transaction. */
function failNextRecordAdd(): void {
  const proto = IDBObjectStore.prototype;
  const add = proto.add;
  proto.add = function (this: IDBObjectStore, ...args) {
    if (this.name !== "provenance") return add.apply(this, args);
    proto.add = add;
    throw new Error("injected provenance write failure");
  };
}

/** createSubject opens a fresh database and wires the quad store as createIndexeddbWorldsSdk does. */
async function createSubject(dbName = `prov-${crypto.randomUUID()}`) {
  const store = new IndexeddbStore({ dbName });
  const chunkStore = new IdbChunkStore({ dbName });
  await chunkStore.openDb();
  const commit = createProjectingCommit({
    store,
    chunkStore,
    provenance: true,
  });
  const quadStore = createIdbQuadStore(store, commit, { enabled: true });
  const subject: HistoryConformanceSubject = {
    commit: async (patch, context) => {
      await quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context);
    },
    storedQuads: () => store.getQuads(),
    records: () => quadStore.provenanceStore.list(),
    failNextWrite: failNextRecordAdd,
    startHistory: () => quadStore.startHistory(),
    stopHistory: () => quadStore.stopHistory(),
    stateAt: (request) => quadStore.stateAt(request),
    erase: (quads) => quadStore.erase({ quads }),
  };
  return { store, quadStore, subject };
}

type Report = Awaited<ReturnType<typeof runProvenanceConformanceSuite>>;

const failures = (report: Report) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("provenance suite - IndexedDB passes every case", async () => {
  const report = await runProvenanceConformanceSuite({
    create: async () => (await createSubject()).subject,
  });
  assert.deepStrictEqual(failures(report), []);
  assert.deepStrictEqual(report.notes ?? [], []);
  assert.deepStrictEqual(report.results.length, 9);
});

test("history suite - IndexedDB passes every case", async () => {
  const report = await runHistoryConformanceSuite({
    create: async () => (await createSubject()).subject,
  });
  assert.deepStrictEqual(failures(report), []);
  assert.deepStrictEqual(report.notes ?? [], []);
  assert.deepStrictEqual(report.results.length, 9);
});

const on = { enabled: true };

const fact = (object: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(object));

test("a commit whose record write fails stores neither its quads nor its records", async () => {
  const { store, subject } = await createSubject();
  await subject.commit({ insertions: [fact("one")], deletions: [] });
  const before = await subject.records();
  failNextRecordAdd();
  await assert.rejects(
    subject.commit({ insertions: [fact("two")], deletions: [fact("one")] }),
  );
  assert.deepStrictEqual(await subject.records(), before);
  const stored = await store.getQuads();
  assert.deepStrictEqual(
    stored.map((q) => q.object.value),
    ["one"],
  );
});

test("records survive reopening the database", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const first = await createSubject(dbName);
  await first.subject.commit({ insertions: [fact("one")], deletions: [] });
  await first.subject.commit({
    insertions: [fact("two")],
    deletions: [fact("one")],
  });
  const recorded = await first.subject.records();
  first.store.close();
  const second = await createSubject(dbName);
  assert.deepStrictEqual(await second.subject.records(), recorded);
  assert.deepStrictEqual(
    recorded.map((r) => r.type),
    ["write", "remove", "write"],
  );
});

test("createIndexeddbWorldsSdk records imports and SPARQL updates durably", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const sdk = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  await sdk.import({
    source: { kind: "quads", quads: [fact("one")] },
    provenance: { writer: "importer" },
  });
  await sdk.sparql({
    query:
      "DELETE DATA { <urn:s> <urn:p> 'one' } ; INSERT DATA { <urn:s> <urn:p> 'two' }",
  });
  const reopened = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  const { results } = await reopened.provenance({});
  assert.deepStrictEqual(
    results.map((r) => [r.quad.object.value, r.records.map((x) => x.type)]),
    [["two", ["write"]]],
  );
  const [removed] = results[0]!.history.supersedes;
  assert.deepStrictEqual(
    [removed?.type, removed?.writer],
    ["remove", undefined],
  );
});

test("a version 3 database upgrades in place and keeps its quads and chunks", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(dbName, 3);
    request.onupgradeneeded = () => {
      const quads = request.result.createObjectStore("quads", {
        keyPath: "key",
      });
      for (const name of ["skey", "pkey", "okey", "gkey"]) {
        quads.createIndex(name, name);
      }
      quads.put(toQuadRow(fact("old")));
      const chunks = request.result.createObjectStore("search_chunks", {
        keyPath: "id",
        autoIncrement: true,
      });
      chunks.createIndex("quad_id", "quad_id");
      chunks.put({ quad_id: "q", subject: "s", predicate: "p", graph: "" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const { store, subject } = await createSubject(dbName);
  const chunks = await new IdbChunkStore({ dbName }).getAllChunks();
  assert.deepStrictEqual(
    chunks.map((chunk) => chunk.quad_id),
    ["q"],
  );
  await subject.commit({ insertions: [fact("new")], deletions: [] });
  const stored = await store.getQuads();
  assert.deepStrictEqual(stored.map((q) => q.object.value).sort(), [
    "new",
    "old",
  ]);
  assert.deepStrictEqual((await subject.records()).length, 1);
});

test("history survives reopening the database", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const sdk = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  const start = await sdk.startHistory();
  const { commitId } = await sdk.import({
    source: { kind: "quads", quads: [fact("one")] },
  });
  await sdk.import({ source: { kind: "quads", quads: [] }, mode: "replace" });
  const reopened = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  assert.deepStrictEqual(await reopened.historyStart(), start);
  const { quads } = await reopened.stateAt({ commitId: commitId! });
  assert.deepStrictEqual(
    quads.map((q) => q.object.value),
    ["one"],
  );
  await reopened.stopHistory();
  const again = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  assert.deepStrictEqual(await again.historyStart(), null);
});

test("createIndexeddbWorldsSdk records nothing unless provenance is on", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const sdk = await createIndexeddbWorldsSdk({ dbName });
  const result = await sdk.import({
    source: { kind: "quads", quads: [fact("one")] },
  });
  assert.deepStrictEqual(result, {});
  await assert.rejects(sdk.provenance({}), { message: PROVENANCE_OFF_MESSAGE });
  await assert.rejects(sdk.startHistory(), { message: HISTORY_OFF_MESSAGE });
  await assert.rejects(sdk.stateAt({ at: new Date().toISOString() }), {
    message: HISTORY_OFF_MESSAGE,
  });
  const later = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  assert.deepStrictEqual((await later.provenance({})).results[0]?.records, []);
});

test("a write with provenance off ends history, so no past state reads wrong", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const recording = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  await recording.startHistory();
  const { commitId } = await recording.import({
    source: { kind: "quads", quads: [fact("one")] },
  });
  const unrecorded = await createIndexeddbWorldsSdk({ dbName });
  await unrecorded.import({ source: { kind: "quads", quads: [fact("two")] } });
  const reopened = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  assert.deepStrictEqual(await reopened.historyStart(), null);
  await assert.rejects(reopened.stateAt({ commitId: commitId! }), {
    name: "HistoryUnavailableError",
  });
});

test("a commit racing another SDK's startHistory keeps its removed text", async () => {
  const dbName = `prov-${crypto.randomUUID()}`;
  const first = await createIndexeddbWorldsSdk({ dbName, provenance: on });
  await first.import({ source: { kind: "quads", quads: [fact("one")] } });
  let entered!: () => void;
  const splitting = new Promise<void>((resolve) => (entered = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const second = await createIndexeddbWorldsSdk({
    dbName,
    provenance: on,
    textSplitter: {
      createDocuments: async (texts) => {
        entered();
        await gate;
        return texts.map((pageContent) => ({ pageContent, metadata: {} }));
      },
    },
  });
  const replacing = second.import({
    source: { kind: "quads", quads: [fact("two")] },
    mode: "replace",
  });
  await splitting;
  const start = await first.startHistory();
  // The replace must be recorded after the start mark, not in the same millisecond.
  await new Promise((resolve) => setTimeout(resolve, 5));
  release();
  await replacing;
  const { quads } = await first.stateAt({ at: start.startedAt });
  assert.deepStrictEqual(
    quads.map((q) => q.object.value),
    ["one"],
  );
});
