// Two SDKs on one database, with the second committing at a fixed point inside
// the first one's history call. Hooks, not timers, decide when it commits.
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "@wazootech/sparql-engine";
import { createIndexeddbWorldsSdk } from "@/indexeddb/sdk/create-indexeddb-sdk.ts";
import { IdbHistory } from "./idb-history.ts";
import { IdbProvenanceStore } from "./idb-provenance-store.ts";

const { namedNode, literal, quad } = DataFactory;

const fact = (object: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(object));

const inHours = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

/** openPair opens two SDKs on one fresh database, which stores the fact "old". */
async function openPair() {
  const dbName = `race-${crypto.randomUUID()}`;
  const options = { dbName, provenance: { enabled: true } };
  const first = await createIndexeddbWorldsSdk(options);
  const second = await createIndexeddbWorldsSdk(options);
  await first.import({ source: { kind: "quads", quads: [fact("old")] } });
  const write = (object: string, recordedAt: string, replace = false) => {
    // A commit records the time it is given, so a test can place it without waiting.
    const provenance = { writer: "second", recordedAt };
    return second.import({
      source: { kind: "quads", quads: [fact(object)] },
      mode: replace ? "replace" : "merge",
      provenance,
    });
  };
  return { first, write };
}

/** onNextQuadRead runs `task` as soon as the next readonly read of the quads is queued. */
function onNextQuadRead(task: () => void): void {
  const proto = IDBObjectStore.prototype;
  const { openCursor, getAll } = proto;
  const queued = <T>(store: IDBObjectStore, request: T): T => {
    if (store.name !== "quads" || store.transaction.mode !== "readonly") {
      return request;
    }
    Object.assign(proto, { openCursor, getAll });
    task();
    return request;
  };
  proto.openCursor = function (this: IDBObjectStore, ...args) {
    return queued(this, openCursor.apply(this, args));
  };
  proto.getAll = function (this: IDBObjectStore, ...args) {
    return queued(this, getAll.apply(this, args as []));
  };
}

/** aroundNextRecordList replaces the next listing of the provenance records. */
function aroundNextRecordList<T>(around: (list: () => Promise<T>) => unknown) {
  const proto = IdbProvenanceStore.prototype;
  const { list } = proto;
  proto.list = function (this: IdbProvenanceStore, query) {
    proto.list = list;
    const run = () => list.call(this, query) as Promise<T>;
    return around(run) as ReturnType<typeof list>;
  };
  return () => (proto.list = list);
}

test("stateAt reads one moment while another SDK commits", async () => {
  const { first, write } = await openPair();
  await first.startHistory();
  let commits: Promise<unknown> | undefined;
  onNextQuadRead(() => {
    commits = write("new", inHours(1), true).then(() =>
      write("old", inHours(3)),
    );
  });
  // Where the records are read apart from the quads, both commits land first.
  const restore = aroundNextRecordList(async (list) => {
    await commits;
    return await list();
  });
  const { quads } = await first.stateAt({ at: inHours(2) });
  restore();
  await commits;
  assert.deepStrictEqual(
    quads.map((q) => q.object.value),
    ["old"],
  );
});

test("startHistory marks one moment while another SDK commits", async () => {
  const { first, write } = await openPair();
  // The commit lands after the records are counted and before the mark is saved.
  const restore = aroundNextRecordList(async (list) => {
    const records = await list();
    await write("new", inHours(1), true);
    return records;
  });
  const { startedAt } = await first.startHistory();
  restore();
  const { quads } = await first.stateAt({ at: startedAt });
  assert.deepStrictEqual(
    quads.map((q) => q.object.value),
    ["new"],
  );
});

test("startHistory starts no earlier than the commits it counts", async () => {
  const { first, write } = await openPair();
  const proto = IdbHistory.prototype;
  const { start } = proto;
  let wroteAt = "";
  // The commit lands after the caller picked a start time and before the mark is saved.
  proto.start = async function (this: IdbHistory, mark) {
    proto.start = start;
    do wroteAt = new Date().toISOString();
    while (wroteAt <= mark.startedAt);
    await write("new", wroteAt);
    return await start.call(this, mark);
  };
  const { startedAt } = await first.startHistory();
  assert.ok(startedAt >= wroteAt, `${startedAt} is before ${wroteAt}`);
  assert.deepStrictEqual(await first.historyStart(), { startedAt });
});
