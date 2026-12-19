import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { hashQuad, InMemoryProvenanceStore } from "@/client/quad-store/mod.ts";
import {
  type HistoryLog,
  InMemoryHistory,
  RdfjsQuadStore,
} from "./rdfjs-quad-store.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (value: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(value));

/** openStore opens a store with provenance on, and its parts. */
function openStore() {
  const provenanceStore = new InMemoryProvenanceStore();
  const historyLog = new InMemoryHistory();
  const store = new RdfjsQuadStore({
    provenance: { enabled: true },
    provenanceStore,
    historyLog,
  });
  const commit = (add: string[], remove: string[] = []) =>
    store
      .createTransaction()
      .removeQuads(remove.map(fact))
      .addQuads(add.map(fact))
      .commit();
  return { store, provenanceStore, historyLog, commit };
}

test("RdfjsQuadStore - an erase that fails to delete records keeps the text of removed facts", async () => {
  const { store, provenanceStore, commit } = openStore();
  await store.startHistory();
  await commit(["a"]);
  const [record] = await provenanceStore.list();
  await commit([], ["a"]);
  provenanceStore.erase = () => Promise.reject(new Error("erase failed"));
  await expect(store.erase({ quads: [fact("a")] })).rejects.toThrow(
    "erase failed",
  );
  const { quads } = await store.stateAt({ commitId: record!.commitId! });
  expect(quads.map((q) => q.object.value)).toStrictEqual(["a"]);
});

test("RdfjsQuadStore - an erase lowers the start mark by the erased facts' earlier records only", async () => {
  const { store, historyLog, commit } = openStore();
  await commit(["a", "b"]);
  const { startedAt } = await store.startHistory();
  await commit(["c"]);
  await store.erase({ quads: [fact("a"), fact("c")] });
  expect(await historyLog.mark()).toStrictEqual({ startedAt, fromRecord: 1 });
});

test("InMemoryHistory - forget without a count leaves the start mark alone", async () => {
  const history = new InMemoryHistory();
  const mark = { startedAt: "2026-12-19T00:00:00.000Z", fromRecord: 2 };
  await history.start(mark);
  await history.forget([]);
  expect(await history.mark()).toStrictEqual(mark);
});

test("RdfjsQuadStore - a supplied erase runs instead, in turn, with the IDs the facts have", async () => {
  const calls: unknown[] = [];
  const store = new RdfjsQuadStore({
    provenance: { enabled: true },
    commit: () => {
      calls.push("commit");
      return Promise.resolve();
    },
    erase: (quads, quadIds) => {
      calls.push({ quads, quadIds });
      return Promise.resolve();
    },
  });
  // A triple term as subject has no quad ID.
  const odd = quad(fact("a") as never, namedNode("urn:p"), literal("odd"));
  const committing = store.createTransaction().addQuad(fact("b")).commit();
  await store.erase({ quads: [fact("a"), odd] });
  await committing;
  expect(calls).toStrictEqual([
    "commit",
    { quads: [fact("a"), odd], quadIds: [hashQuad(fact("a"))] },
  ]);
});

test("RdfjsQuadStore - erase rejects when the history log cannot forget", async () => {
  const historyLog: HistoryLog = new InMemoryHistory();
  historyLog.forget = undefined;
  const store = new RdfjsQuadStore({
    provenance: { enabled: true },
    historyLog,
  });
  await expect(store.erase({ quads: [fact("a")] })).rejects.toThrow(
    "cannot erase",
  );
});
