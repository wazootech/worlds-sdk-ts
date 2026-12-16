import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import {
  hashQuad,
  HistoryUnavailableError,
  InMemoryProvenanceStore,
} from "@/client/quad-store/mod.ts";
import { eraseFacts, InMemoryHistory } from "./rdfjs-quad-store-history.ts";

const a = DataFactory.quad(
  DataFactory.namedNode("urn:s"),
  DataFactory.namedNode("urn:p"),
  DataFactory.literal("a"),
);

test("InMemoryHistory - text removed before history started is not kept", () => {
  const history = new InMemoryHistory();
  history.keep([a]);
  history.start(0);
  const later = new Date(Date.now() + 60_000).toISOString();
  const records = [
    { quadId: hashQuad(a), recordedAt: later, type: "remove" as const },
  ];
  expect(() =>
    history.stateAt({ at: new Date().toISOString() }, [], records),
  ).toThrow(HistoryUnavailableError);
});

test("InMemoryHistory - stopping drops the kept text", () => {
  const history = new InMemoryHistory();
  history.start(0);
  history.keep([a]);
  history.stop();
  expect(history.startMark()).toBeNull();
  history.start(0);
  const later = new Date(Date.now() + 60_000).toISOString();
  const records = [
    { quadId: hashQuad(a), recordedAt: later, type: "remove" as const },
  ];
  expect(() =>
    history.stateAt({ at: new Date().toISOString() }, [], records),
  ).toThrow(HistoryUnavailableError);
});

test("eraseFacts - drops the kept text of an erased fact", async () => {
  const history = new InMemoryHistory();
  history.start(0);
  history.keep([a]);
  const provenanceStore = new InMemoryProvenanceStore();
  await eraseFacts(
    { write: () => Promise.resolve(), provenanceStore, history },
    [a],
  );
  const later = new Date(Date.now() + 60_000).toISOString();
  const records = [
    { quadId: hashQuad(a), recordedAt: later, type: "remove" as const },
  ];
  expect(() =>
    history.stateAt({ at: new Date().toISOString() }, [], records),
  ).toThrow(HistoryUnavailableError);
});
