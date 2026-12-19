import { expect, test } from "bun:test";
import { MemoryStore } from "@wazootech/sparql-engine";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import { RdfjsQuadStore } from "@/rdfjs/rdfjs-quad-store.ts";
import {
  checkConcurrentWriters,
  type HistoryConformanceSubject,
} from "./mod.ts";

/** openSubject opens an in-memory world whose commits go through `change` first. */
function openSubject(
  change = (subject: HistoryConformanceSubject) => subject,
): HistoryConformanceSubject {
  const store = new MemoryStore();
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: { enabled: true },
  });
  return change({
    commit: (patch, context) =>
      quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context),
    storedQuads: () => collectQuadsFromStream(store.match()),
    records: () => quadStore.provenanceStore.list(),
    startHistory: () => quadStore.startHistory(),
    stopHistory: () => quadStore.stopHistory(),
    stateAt: (request) => quadStore.stateAt(request),
    erase: (quads) => quadStore.erase({ quads }),
  });
}

test("checkConcurrentWriters - the in-memory store passes", async () => {
  const subject = openSubject();
  expect(await checkConcurrentWriters([subject, subject, subject])).toEqual([]);
  expect((await subject.records()).length).toBeGreaterThan(20);
});

test("checkConcurrentWriters - reports lost records, lost facts and failed writes", async () => {
  const lostRecord = openSubject((subject) => ({
    ...subject,
    records: async () => (await subject.records()).slice(1),
  }));
  expect((await checkConcurrentWriters([lostRecord])).length).toBeGreaterThan(
    0,
  );

  const lostFact = openSubject((subject) => ({
    ...subject,
    storedQuads: async () => [],
  }));
  expect(await checkConcurrentWriters([lostFact])).toEqual([
    "a finished commit is not stored",
    "the stored facts are not what the records say",
  ]);

  const failing = openSubject((subject) => ({
    ...subject,
    commit: () => Promise.reject(new Error("deadlock")),
  }));
  expect(await checkConcurrentWriters([failing])).toEqual([
    "writer 0: Error: deadlock",
  ]);

  const dropping = openSubject((subject) => ({
    ...subject,
    commit: () => Promise.resolve(),
  }));
  expect(await checkConcurrentWriters([dropping])).toEqual([
    "a finished commit is not stored",
    "a finished commit has no record",
  ]);
});
