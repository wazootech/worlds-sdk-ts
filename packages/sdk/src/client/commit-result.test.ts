import { expect, test } from "bun:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { WorldsSdk } from "./client.ts";
import { createMemoryWorldsSdk } from "../memory/mod.ts";
import { Transaction } from "./quad-store/mod.ts";
import type { ImportRequest, QuadStoreInterface } from "./quad-store/mod.ts";

const { literal, namedNode, quad } = DataFactory;
const red = quad(namedNode("urn:car"), namedNode("urn:color"), literal("red"));

/** importRed is an import of the one fact `red`. */
const importRed: ImportRequest = { source: { kind: "quads", quads: [red] } };

test("import - returns the commit ID its records carry", async () => {
  const sdk = createMemoryWorldsSdk({ provenance: { enabled: true } });
  const { commitId } = await sdk.import(importRed);
  const [{ records }] = (await sdk.provenance({})).results;
  expect(commitId).toBeString();
  expect(records.map((record) => record.commitId)).toStrictEqual([commitId]);
  const second = await sdk.import({
    source: {
      kind: "quads",
      quads: [quad(red.subject, red.predicate, literal("blue"))],
    },
  });
  expect(second.commitId).toBeString();
  expect(second.commitId).not.toBe(commitId);
});

test("import - a commit that changes nothing has no commit ID", async () => {
  const sdk = createMemoryWorldsSdk();
  await sdk.import(importRed);
  expect(await sdk.import(importRed)).toStrictEqual({});
  expect(
    await sdk.import({ source: { kind: "quads", quads: [] } }),
  ).toStrictEqual({});
});

test("import - a quad store that reports nothing gives an empty result", async () => {
  const quadStore: QuadStoreInterface = {
    import: () => Promise.resolve(),
    export: () => Promise.resolve({ kind: "quads", quads: [] }),
  };
  expect(await new WorldsSdk({ quadStore }).import(importRed)).toStrictEqual(
    {},
  );
});

test("Transaction - commitWithResult returns what the handler reports", async () => {
  const reporting = new Transaction({
    commit: () => Promise.resolve({ commitId: "c1" }),
  });
  expect(await reporting.add(red).commitWithResult()).toStrictEqual({
    commitId: "c1",
  });
  expect(await reporting.commitWithResult()).toStrictEqual({});

  const silent = new Transaction({ fallbackCommit: () => Promise.resolve() });
  expect(await silent.add(red).commitWithResult()).toStrictEqual({});
});

test("commitWithResult requires a handler even for an empty transaction", async () => {
  await expect(new Transaction({}).commitWithResult()).rejects.toThrow(
    /commit.*fallbackCommit/i,
  );
});

test("Transaction - commit resolves to nothing, as the SPARQL engine expects", async () => {
  let committed = 0;
  const transaction = new Transaction({
    commit: () => {
      committed++;
      return Promise.resolve({ commitId: "c1" });
    },
  });
  expect(await transaction.add(red).commit()).toBeUndefined();
  expect(committed).toBe(1);
});
