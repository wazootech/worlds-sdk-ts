import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import {
  hashQuad,
  HistoryUnavailableError,
  InMemoryProvenanceStore,
} from "@/client/quad-store/mod.ts";
import {
  eraseFacts,
  InMemoryHistory,
  readPastState,
} from "./rdfjs-quad-store-history.ts";

const a = DataFactory.quad(
  DataFactory.namedNode("urn:s"),
  DataFactory.namedNode("urn:p"),
  DataFactory.literal("a"),
);

/** readBeforeRemoval reads the state before a later removal of `a`, which needs its kept text. */
async function readBeforeRemoval(history: InMemoryHistory) {
  const recordedAt = new Date(Date.now() + 60_000).toISOString();
  const provenanceStore = new InMemoryProvenanceStore();
  await provenanceStore.record({
    quadId: hashQuad(a),
    recordedAt,
    type: "remove",
  });
  const source = { store: new MemoryStore(), provenanceStore, history };
  return await readPastState(source, { at: new Date().toISOString() });
}

const mark = () => ({ startedAt: new Date().toISOString(), fromRecord: 0 });

test("InMemoryHistory - text removed before history started is not kept", async () => {
  const history = new InMemoryHistory();
  await history.keep([a]);
  await history.start(mark());
  await expect(readBeforeRemoval(history)).rejects.toThrow(
    HistoryUnavailableError,
  );
});

test("InMemoryHistory - with the text kept, the past state is read", async () => {
  const history = new InMemoryHistory();
  await history.start(mark());
  await history.keep([a]);
  expect(await readBeforeRemoval(history)).toStrictEqual([a]);
});

test("InMemoryHistory - stopping drops the kept text, and start keeps the first mark", async () => {
  const history = new InMemoryHistory();
  const first = await history.start(mark());
  expect(await history.start({ ...mark(), fromRecord: 5 })).toBe(first);
  await history.keep([a]);
  await history.stop();
  expect(await history.mark()).toBeNull();
  await history.start(mark());
  await expect(readBeforeRemoval(history)).rejects.toThrow(
    HistoryUnavailableError,
  );
});

test("eraseFacts - drops the kept text of an erased fact", async () => {
  const history = new InMemoryHistory();
  await history.start(mark());
  await history.keep([a]);
  const provenanceStore = new InMemoryProvenanceStore();
  await eraseFacts(
    { write: () => Promise.resolve(), provenanceStore, history },
    [a],
    [hashQuad(a)],
  );
  await expect(readBeforeRemoval(history)).rejects.toThrow(
    HistoryUnavailableError,
  );
});
