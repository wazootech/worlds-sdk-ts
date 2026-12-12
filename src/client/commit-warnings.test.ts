import { expect, test } from "bun:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { WorldsSdk } from "./client.ts";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { sparqlTransaction, Transaction } from "./quad-store/mod.ts";
import type {
  CommitResult,
  ImportRequest,
  Patch,
  QuadStoreInterface,
} from "./quad-store/mod.ts";
import type {
  SparqlEngineInterface,
  SparqlResponse,
} from "./sparql-engine/mod.ts";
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

/** updating is an SDK whose updates commit through `commit`. */
function updating(commit: () => Promise<void | CommitResult>): WorldsSdk {
  const store = new MemoryStore();
  return new WorldsSdk({
    sparqlEngine: new WazooSparqlEngine({
      store,
      createTransaction: () => sparqlTransaction(new Transaction({ commit })),
    }),
  });
}

const INSERT = "INSERT DATA { <urn:car> <urn:color> 'red' }";

test("sparql - an update returns its commit's warnings", async () => {
  const sdk = updating(() =>
    Promise.resolve({ commitId: "c1", warnings: [warning] }),
  );
  expect(await sdk.sparql({ query: INSERT })).toStrictEqual({
    kind: "void",
    warnings: [warning],
  });
});

test("sparql - an update without warnings has no warnings field", async () => {
  for (const result of [undefined, {}, { commitId: "c1" }, { warnings: [] }]) {
    const sdk = updating(() => Promise.resolve(result));
    expect(await sdk.sparql({ query: INSERT })).toStrictEqual({
      kind: "void",
    });
  }
});

test("sparql - ignores a commit value that is not a CommitResult", async () => {
  for (const commit of [0, "x", null, { warnings: "x" }]) {
    const engine: SparqlEngineInterface = {
      execute: () =>
        Promise.resolve({ kind: "void", commit } as SparqlResponse),
    };
    const sdk = new WorldsSdk({ sparqlEngine: engine });
    expect(await sdk.sparql({ query: INSERT })).toStrictEqual({
      kind: "void",
    });
  }
});

test("sparql - a query's response is passed on unchanged", async () => {
  const response: SparqlResponse = {
    kind: "ask",
    data: { head: {}, boolean: true },
  };
  const sdk = new WorldsSdk({
    sparqlEngine: { execute: () => Promise.resolve(response) },
  });
  expect(await sdk.sparql({ query: "ASK {}" })).toBe(response);
});

test("sparqlTransaction - rolls back and buffers through the transaction", async () => {
  let committed: Patch | undefined;
  const transaction = new Transaction({
    commit: (patch) => {
      committed = patch;
      return Promise.resolve({ warnings: [warning] });
    },
  });
  const adapted = sparqlTransaction(transaction);
  adapted.add(red);
  adapted.rollback();
  expect(await adapted.commit()).toStrictEqual({});
  adapted.add(red);
  adapted.delete(red);
  adapted.add(red);
  expect(await adapted.commit()).toStrictEqual({ warnings: [warning] });
  expect(committed?.insertions).toStrictEqual([red]);
});
