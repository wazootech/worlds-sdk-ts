import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import {
  createRdfjsStoreCommitHandler,
  hashQuad,
  InMemoryProvenanceStore,
} from "@/client/quad-store/mod.ts";
import {
  planPatchProvenance,
  planStoredProvenance,
} from "./plan-patch-provenance.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";

const fact = (object: string) =>
  DataFactory.quad(
    DataFactory.namedNode("urn:s"),
    DataFactory.namedNode("urn:p"),
    DataFactory.literal(object),
  );

test("planPatchProvenance - plans only real changes, linked, under one commit ID", async () => {
  const store = new MemoryStore();
  store.addQuad(fact("one"));
  const plan = await planPatchProvenance(store, {
    insertions: [fact("one"), fact("two")],
    deletions: [fact("one"), fact("absent")],
  });
  // fact("one") is both deleted and inserted, so nothing is planned for it.
  expect(plan.records.map((r) => [r.type, r.quadId])).toStrictEqual([
    ["write", hashQuad(fact("two"))],
  ]);
  expect(plan.records[0]?.commitId).toStrictEqual(plan.commitId);
  expect(store.size).toStrictEqual(1);
});

test("RdfjsQuadStore - a recordingCommit records, and the store records nothing itself", async () => {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  const provenanceStore = new InMemoryProvenanceStore();
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: { enabled: true },
    provenanceStore,
    recordingCommit: async (patch, context) => {
      const plan = await planPatchProvenance(store, patch, context);
      await write(patch, context);
      return plan;
    },
  });
  const result = await quadStore.import({
    source: { kind: "quads", quads: [fact("one")] },
  });
  expect(result.commitId).toBeString();
  expect(await provenanceStore.list()).toStrictEqual([]);
});

test("planStoredProvenance - no record is older than the newest one stored", async () => {
  const { quad, namedNode, literal } = DataFactory;
  const fact = quad(namedNode("urn:s"), namedNode("urn:p"), literal("v"));
  const patch = { insertions: [fact], deletions: [] };
  const last = new Date(Date.now() + 60_000).toISOString();
  const ahead = await planStoredProvenance([], patch, undefined, last);
  expect(ahead.records.map((r) => r.recordedAt)).toEqual([last]);
  const behind = await planStoredProvenance([], patch, undefined, "2020");
  expect(behind.records[0]!.recordedAt > "2021").toBe(true);
});
