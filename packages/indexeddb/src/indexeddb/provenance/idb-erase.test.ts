// Erasing while another SDK on the same database writes. Hooks, not timers,
// decide when the other one does.
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { DataFactory } from "@wazootech/sparql-engine";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import { checkHistoryAgrees } from "@wazootech/worlds-sdk/testing";
import { IndexeddbStore } from "@/indexeddb/rdfjs-store/indexeddb-store.ts";
import { createIndexeddbWorldsSdk } from "@/indexeddb/sdk/create-indexeddb-sdk.ts";
import { IdbChunkStore } from "@/indexeddb/search-index/idb-chunk-store.ts";
import { IdbHistory } from "./idb-history.ts";
import { createSubject } from "./idb-provenance-subject.ts";

const { namedNode, literal, quad } = DataFactory;

const fact = (object: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(object));

const add = (...objects: string[]) => ({
  insertions: objects.map(fact),
  deletions: [],
});

const remove = (...objects: string[]) => ({
  insertions: [],
  deletions: objects.map(fact),
});

/** openPair opens two connections to one fresh database. */
async function openPair() {
  const dbName = `erase-${crypto.randomUUID()}`;
  const eraser = await createSubject(dbName);
  const other = await createSubject(dbName);
  const history = new IdbHistory(other.store);
  return { dbName, eraser, other, history };
}

/**
 * beforeTransaction runs `task` in the gap before the `index`th transaction
 * `store` opens from now on, or returns false from `ran` if there is none.
 */
function beforeTransaction(
  store: IndexeddbStore,
  index: number,
  task: () => Promise<unknown>,
) {
  const openDb = store.openDb.bind(store);
  let opened = 0;
  store.openDb = async () => {
    if (opened++ === index) await task();
    return await openDb();
  };
  return { ran: () => opened > index };
}

/** GAPS is more transactions than the old erase opened, so every gap is tried. */
const GAPS = Array.from({ length: 8 }, (_, index) => index);

test("another SDK removing the fact again during an erase leaves every state readable", async () => {
  for (const index of GAPS) {
    const { eraser, other } = await openPair();
    await eraser.subject.startHistory();
    await eraser.subject.commit(add("x", "kept"));
    const writeAgain = async () => {
      await other.subject.commit(add("x"));
      await other.subject.commit(remove("x"));
    };
    const gap = beforeTransaction(eraser.store, index, writeAgain);
    await eraser.subject.erase([fact("x")]);
    if (!gap.ran()) await writeAgain();
    const problems = await checkHistoryAgrees(other.subject);
    assert.deepStrictEqual(problems, [], `gap ${index}`);
  }
});

test("another SDK adding the fact again during an erase keeps its record", async () => {
  for (const index of GAPS) {
    const { eraser, other } = await openPair();
    await eraser.subject.startHistory();
    await eraser.subject.commit(add("x", "kept"));
    const addAgain = () => other.subject.commit(add("x"));
    const gap = beforeTransaction(eraser.store, index, addAgain);
    await eraser.subject.erase([fact("x")]);
    if (!gap.ran()) await addAgain();
    const problems = await checkHistoryAgrees(other.subject);
    assert.deepStrictEqual(problems, [], `gap ${index}`);
  }
});

test("a commit started while the erase deletes records lands after it", async () => {
  const { eraser, other } = await openPair();
  await eraser.subject.startHistory();
  await eraser.subject.commit(add("x", "kept"));
  const proto = IDBCursor.prototype;
  const { delete: deleteRow } = proto;
  let commit: Promise<unknown> | undefined;
  proto.delete = function (this: IDBCursor) {
    proto.delete = deleteRow;
    commit = other.subject.commit(add("x", "new"));
    return deleteRow.call(this);
  };
  await eraser.subject.erase([fact("x")]);
  assert.ok(commit, "the commit must start during the erase");
  await commit;
  assert.deepStrictEqual(await checkHistoryAgrees(other.subject), []);
});

test("two SDKs erasing one fact lower the start mark once", async () => {
  for (const index of GAPS) {
    const { eraser, other, history } = await openPair();
    await eraser.subject.commit(add("x", "a", "b"));
    await eraser.subject.startHistory();
    await eraser.subject.commit(add("later"));
    const gap = beforeTransaction(eraser.store, index, () =>
      other.subject.erase([fact("x")]),
    );
    await eraser.subject.erase([fact("x")]);
    const mark = await history.mark();
    assert.equal(mark?.fromRecord, 2, `gap ${index}, ran: ${gap.ran()}`);
  }
});

test("an erase that fails partway changes nothing", async () => {
  const { eraser, history } = await openPair();
  await eraser.subject.commit(add("x", "kept"));
  await eraser.subject.startHistory();
  await eraser.subject.commit(add("y"));
  await eraser.subject.commit(remove("y"));
  const read = async () => ({
    stored: (await eraser.store.getQuads()).map(hashQuad),
    records: await eraser.subject.records(),
    mark: await history.mark(),
    removed: [...(await history.removedQuads()).keys()],
  });
  const before = await read();
  const proto = IDBCursor.prototype;
  const { delete: deleteRow } = proto;
  let deleted = 0;
  proto.delete = function (this: IDBCursor) {
    // The second record is deleted last of all, so everything else is queued.
    if (++deleted === 2) throw new Error("injected failure");
    return deleteRow.call(this);
  };
  try {
    await assert.rejects(eraser.subject.erase([fact("x"), fact("y")]));
  } finally {
    proto.delete = deleteRow;
  }
  assert.deepStrictEqual(await read(), before);
});

test("erasing takes out a fact that has no quad ID", async () => {
  const { eraser } = await openPair();
  const odd = quad(fact("x") as never, namedNode("urn:p"), literal("odd"));
  assert.throws(() => hashQuad(odd));
  await eraser.store.applyPatch({ insertions: [odd], deletions: [] });
  await eraser.subject.commit(add("x", "kept"));
  await eraser.subject.erase([odd, fact("x")]);
  const stored = await eraser.store.getQuads();
  assert.deepStrictEqual(
    stored.map((q) => q.object.value),
    ["kept"],
  );
});

test("erasing drops the search chunks, also of a fact the filter leaves out", async () => {
  const dbName = `erase-${crypto.randomUUID()}`;
  const names = { chunkStoreName: "my_chunks", provenanceStoreName: "mine" };
  const options = {
    dbName,
    ...names,
    provenance: { enabled: true },
    textSplitter: new RecursiveCharacterTextSplitter(),
  };
  const all = await createIndexeddbWorldsSdk(options);
  const quads = ["x", "y", "kept"].map(fact);
  await all.import({ source: { kind: "quads", quads } });
  const filtered = await createIndexeddbWorldsSdk({
    ...options,
    exclude: { predicates: ["urn:p"] },
  });
  await all.erase({ quads: [fact("x")] });
  await filtered.erase({ quads: [fact("y")] });
  const chunks = await new IdbChunkStore({ dbName, ...names }).getAllChunks();
  assert.deepStrictEqual(
    chunks.map((chunk) => chunk.value),
    ["kept"],
  );
  const store = new IndexeddbStore({ dbName, ...names });
  assert.equal(await store.countQuads(), 1);
});
