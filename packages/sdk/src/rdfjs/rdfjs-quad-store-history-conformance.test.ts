import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import {
  checkHistoryRequest,
  createRdfjsStoreCommitHandler,
  HistoryUnavailableError,
  InMemoryProvenanceStore,
  replayHistory,
} from "@/client/quad-store/mod.ts";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import type { HistoryStart } from "@/client/quad-store/mod.ts";
import {
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@/testing/mod.ts";
import type { HistoryConformanceSubject } from "@/testing/mod.ts";
import type { ParityReport } from "@/testing/parity-types.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";

function createSubject(options?: { history?: boolean }) {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  let failNext = false;
  const quadStore = new RdfjsQuadStore({
    provenance: { enabled: true },
    store,
    history: options?.history,
    commit: (patch, context) => {
      if (!failNext) return write(patch, context);
      failNext = false;
      return Promise.reject(new Error("write failed on purpose"));
    },
  });
  const subject: HistoryConformanceSubject = {
    commit: (patch, context) =>
      quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context),
    storedQuads: () =>
      collectQuadsFromStream(store.match(null, null, null, null)),
    records: () => quadStore.provenanceStore.list(),
    failNextWrite: () => {
      failNext = true;
    },
    startHistory: () => quadStore.startHistory(),
    stopHistory: () => quadStore.stopHistory(),
    stateAt: (request) => quadStore.stateAt(request),
    erase: (quads) => quadStore.erase({ quads }),
  };
  return { quadStore, subject };
}

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("history suite - the in-memory store passes every case", async () => {
  const report = await runHistoryConformanceSuite({
    create: () => createSubject().subject,
  });
  expect(failures(report)).toStrictEqual([]);
  expect(report.results.length).toStrictEqual(9);
});

test("history suite - the provenance suite still passes with history on", async () => {
  const report = await runProvenanceConformanceSuite({
    create: async () => {
      const { subject } = createSubject();
      await subject.startHistory();
      return subject;
    },
  });
  expect(failures(report)).toStrictEqual([]);
});

test("history suite - a store that loses the text of removed facts fails", async () => {
  const report = await runHistoryConformanceSuite({
    randomCommits: 50,
    create: () => {
      const { subject } = createSubject();
      let start: HistoryStart | undefined;
      let fromRecord = 0;
      const forgetful: HistoryConformanceSubject = {
        ...subject,
        startHistory: async () => {
          fromRecord = (await subject.records()).length;
          start = await subject.startHistory();
          return start;
        },
        stateAt: async (request) => {
          checkHistoryRequest(request);
          if (!start) throw new HistoryUnavailableError("History is off.");
          const records = (await subject.records()).slice(fromRecord);
          const stored = await subject.storedQuads();
          const removedQuads = new Map();
          return {
            quads: replayHistory({
              stored,
              records,
              removedQuads,
              start,
              request,
            }),
          };
        },
      };
      return forgetful;
    },
  });
  const failed = report.results.filter((r) => !r.ok).map((r) => r.name);
  expect(failed).toContain("the state at a commit is what was stored after it");
  expect(failed).toContain("random commits can all be read back");
});

test("RdfjsQuadStore - the history option starts history at construction", async () => {
  const { quadStore } = createSubject({ history: true });
  const start = await quadStore.historyStart();
  expect(start?.startedAt).toBeString();
  const fact = DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal("o"),
  );
  await quadStore.import({ source: { kind: "quads", quads: [fact] } });
  await quadStore.import({
    source: { kind: "quads", quads: [] },
    mode: "replace",
  });
  const [record] = await quadStore.provenanceStore.list();
  const { quads } = await quadStore.stateAt({ commitId: record!.commitId });
  expect(quads).toHaveLength(1);
});

test("RdfjsQuadStore - with history off, stateAt rejects", async () => {
  const { quadStore } = createSubject();
  expect(await quadStore.historyStart()).toBeNull();
  await expect(
    quadStore.stateAt({ at: new Date().toISOString() }),
  ).rejects.toBeInstanceOf(HistoryUnavailableError);
});

test("history suite - erasing only from the store fails the erase cases", async () => {
  const report = await runHistoryConformanceSuite({
    randomCommits: 10,
    create: () => {
      const { subject } = createSubject();
      return {
        ...subject,
        erase: (quads) => subject.commit({ insertions: [], deletions: quads }),
      };
    },
  });
  const failed = report.results.filter((r) => !r.ok).map((r) => r.name);
  expect(failed).toStrictEqual([
    "erasing leaves no trace of a fact",
    "erasing works with history off",
    "erasing a fact from before the start keeps history",
  ]);
});

test("RdfjsQuadStore - erase refuses, and changes nothing, without an erasable provenance store", async () => {
  const inner = new InMemoryProvenanceStore();
  const quadStore = new RdfjsQuadStore({
    provenance: { enabled: true },
    provenanceStore: {
      record: (input) => inner.record(input),
      list: (query) => inner.list(query),
      history: (quadId) => inner.history(quadId),
    },
  });
  const fact = DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal("o"),
  );
  await quadStore.import({ source: { kind: "quads", quads: [fact] } });
  await expect(quadStore.erase({ quads: [fact] })).rejects.toThrow(
    "cannot erase",
  );
  const exported = await quadStore.export({ format: { kind: "quads" } });
  expect(JSON.stringify(exported)).toContain("urn:s");
});
