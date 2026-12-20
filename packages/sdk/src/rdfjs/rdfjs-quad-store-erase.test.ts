import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { InMemoryProvenanceStore } from "@/client/quad-store/mod.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";
import { eraseFacts, InMemoryHistory } from "./rdfjs-quad-store-history.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (value: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(value));

/** openStore opens a store with provenance on, and its parts. */
function openStore() {
  const provenanceStore = new InMemoryProvenanceStore();
  const store = new RdfjsQuadStore({
    provenance: { enabled: true },
    provenanceStore,
  });
  const commit = (add: string[], remove: string[] = []) =>
    store
      .createTransaction()
      .removeQuads(remove.map(fact))
      .addQuads(add.map(fact))
      .commit();
  return { store, provenanceStore, commit };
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
  const { provenanceStore, commit } = openStore();
  const history = new InMemoryHistory();
  await commit(["a", "b"]);
  const startedAt = new Date().toISOString();
  await history.start({ startedAt, fromRecord: 2 });
  await commit(["c"]);
  const write = () => Promise.resolve();
  await eraseFacts({ write, provenanceStore, history }, [fact("a"), fact("c")]);
  expect(await history.mark()).toStrictEqual({ startedAt, fromRecord: 1 });
});

test("InMemoryHistory - forget without a count leaves the start mark alone", async () => {
  const history = new InMemoryHistory();
  const mark = { startedAt: "2026-12-19T00:00:00.000Z", fromRecord: 2 };
  await history.start(mark);
  await history.forget([]);
  expect(await history.mark()).toStrictEqual(mark);
});
