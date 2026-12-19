import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import {
  createRdfjsStoreCommitHandler,
  hashQuad,
  InMemoryProvenanceStore,
} from "@/client/quad-store/mod.ts";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import { runProvenanceConformanceSuite } from "@/testing/mod.ts";
import type {
  ProvenanceConformanceSubject,
  ProvenanceConformanceSuiteOptions,
} from "@/testing/mod.ts";
import type { ParityReport } from "@/testing/parity-types.ts";
import { RdfjsQuadStore, recordPatchProvenance } from "./rdfjs-quad-store.ts";

function createSubject(): ProvenanceConformanceSubject {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  let failNext = false;
  const quadStore = new RdfjsQuadStore({
    provenance: { enabled: true },
    store,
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
    storedQuads: () =>
      collectQuadsFromStream(store.match(null, null, null, null)),
    records: () => quadStore.provenanceStore.list(),
    failNextWrite: () => {
      failNext = true;
    },
  };
}

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

test("provenance suite - the in-memory store passes every case", async () => {
  const report = await runProvenanceConformanceSuite({ create: createSubject });
  expect(failures(report)).toStrictEqual([]);
  expect(report.results.length).toStrictEqual(9);
});

test("provenance suite - recording every insertion and deletion fails it", async () => {
  const options: ProvenanceConformanceSuiteOptions = {
    randomCommits: 50,
    create: () => {
      const store = new MemoryStore();
      const write = createRdfjsStoreCommitHandler(store);
      const provenanceStore = new InMemoryProvenanceStore();
      return {
        commit: async (patch, context) => {
          await write(patch, context);
          await recordPatchProvenance({ provenanceStore, patch, context });
        },
        storedQuads: () =>
          collectQuadsFromStream(store.match(null, null, null, null)),
        records: () => provenanceStore.list(),
      };
    },
  };
  const report = await runProvenanceConformanceSuite(options);
  const failed = report.results.filter((r) => !r.ok).map((r) => r.name);
  expect(failed).toContain("writing a stored quad again records nothing");
  expect(failed).toContain("deleting records a remove only for a stored quad");
  expect(report.notes?.length).toStrictEqual(1);
});

test("recordPatchProvenance - a raw patch deleting and re-adding a stored quad records nothing", async () => {
  const provenanceStore = new InMemoryProvenanceStore();
  const stored = DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal("o"),
  );
  await recordPatchProvenance({
    provenanceStore,
    patch: { insertions: [stored], deletions: [stored] },
    existingQuadIds: new Set([hashQuad(stored)]),
  });
  expect(await provenanceStore.list()).toStrictEqual([]);
});

test("RdfjsQuadStore - records provenance with only provenance on", async () => {
  const quadStore = new RdfjsQuadStore({ provenance: { enabled: true } });
  const stored = DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal("o"),
  );
  await quadStore.import({ source: { kind: "quads", quads: [stored] } });
  const records = await quadStore.provenanceStore.list();
  expect(records.map((record) => record.quadId)).toStrictEqual([
    hashQuad(stored),
  ]);
});

test("RdfjsQuadStore - with no options, records nothing and refuses provenance and history", async () => {
  const quadStore = new RdfjsQuadStore();
  const stored = DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal("o"),
  );
  const result = await quadStore.import({
    source: { kind: "quads", quads: [stored] },
  });
  expect(result).toStrictEqual({});
  expect(await quadStore.provenanceStore.list()).toStrictEqual([]);
  await expect(quadStore.provenanceQuery({})).rejects.toThrow(
    /^Provenance is not configured\.$/,
  );
  await expect(quadStore.historyStart()).rejects.toThrow(
    /^History is not configured: turn on provenance\.$/,
  );
});
