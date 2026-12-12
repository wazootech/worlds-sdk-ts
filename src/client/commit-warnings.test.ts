import { expect, test } from "bun:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { WorldsSdk } from "./client.ts";
import { Transaction } from "./quad-store/mod.ts";
import type {
  CommitResult,
  ImportRequest,
  QuadStoreInterface,
} from "./quad-store/mod.ts";
import type { ShaclViolation } from "@/shacl/mod.ts";

const { literal, namedNode, quad } = DataFactory;
const red = quad(namedNode("urn:car"), namedNode("urn:color"), literal("red"));
const importRed: ImportRequest = { source: { kind: "quads", quads: [red] } };

const warning: ShaclViolation = {
  focusNode: "urn:car",
  path: "urn:color",
  constraint: "MaxCount",
  message: "Has more than one color",
  severity: "Warning",
};

/** reporting is a quad store whose import reports `result`. */
function reporting(result: void | CommitResult): WorldsSdk {
  const quadStore: QuadStoreInterface = {
    import: () => Promise.resolve(result),
    export: () => Promise.resolve({ kind: "quads", quads: [] }),
  };
  return new WorldsSdk({ quadStore });
}

test("import - returns the warnings the quad store reports", async () => {
  const sdk = reporting({ commitId: "c1", warnings: [warning] });
  expect(await sdk.import(importRed)).toStrictEqual({
    commitId: "c1",
    warnings: [warning],
  });
});

test("import - leaves out an empty list of warnings", async () => {
  expect(
    await reporting({ commitId: "c1", warnings: [] }).import(importRed),
  ).toStrictEqual({ commitId: "c1" });
  expect(await reporting({ warnings: [] }).import(importRed)).toStrictEqual({});
});

test("Transaction - commitWithResult passes the handler's warnings on", async () => {
  const transaction = new Transaction({
    commit: () => Promise.resolve({ warnings: [warning] }),
  });
  expect(await transaction.add(red).commitWithResult()).toStrictEqual({
    warnings: [warning],
  });
});
