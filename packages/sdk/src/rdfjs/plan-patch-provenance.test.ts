import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import { hashQuad } from "@/client/quad-store/mod.ts";
import { planPatchProvenance } from "./plan-patch-provenance.ts";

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
