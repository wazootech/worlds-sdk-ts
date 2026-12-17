import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import type * as rdfjs from "@rdfjs/types";
import type { TransactionContext } from "@/client/quad-store/transaction-context.ts";
import { Transaction, type TransactionOptions } from "./transaction.ts";
import { importViaTransaction } from "./import-export-via-transaction.ts";

const { namedNode, literal, quad } = DataFactory;

const fixtureQuad1 = quad(
  namedNode("http://example.org/s1"),
  namedNode("http://example.org/p1"),
  literal("one"),
);
const fixtureQuad2 = quad(
  namedNode("http://example.org/s2"),
  namedNode("http://example.org/p2"),
  literal("two"),
);

function createRecordingTransaction(): {
  createTransaction: () => Transaction;
  bufferedQuads: () => rdfjs.Quad[];
  lastCommitContext: () => TransactionContext | undefined;
} {
  const buffered: rdfjs.Quad[] = [];
  let lastContext: TransactionContext | undefined;

  const createTransaction = (): Transaction => {
    const tx = new Transaction({
      commit: (patch, context) => {
        lastContext = context;
        // push insertions
        for (const quad of patch.insertions) {
          buffered.push(quad);
        }
        return Promise.resolve();
      },
    });
    return tx;
  };

  return {
    createTransaction,
    bufferedQuads: () => buffered,
    lastCommitContext: () => lastContext,
  };
}

test("importViaTransaction - buffers quads and commits with merge mode", async () => {
  const recording = createRecordingTransaction();

  await importViaTransaction(
    {
      mode: "merge",
      source: { kind: "quads", quads: [fixtureQuad1, fixtureQuad2] },
    },
    { createTransaction: recording.createTransaction },
  );

  expect(recording.bufferedQuads().length).toStrictEqual(2);
  expect(recording.lastCommitContext()?.importMode).toStrictEqual("merge");
});

test("importViaTransaction - defaults mode to merge", async () => {
  const recording = createRecordingTransaction();

  await importViaTransaction(
    { source: { kind: "quads", quads: [fixtureQuad1] } },
    { createTransaction: recording.createTransaction },
  );

  expect(recording.lastCommitContext()?.importMode).toStrictEqual("merge");
});

test("importViaTransaction - passes replace mode to commit context", async () => {
  const recording = createRecordingTransaction();

  await importViaTransaction(
    { mode: "replace", source: { kind: "quads", quads: [fixtureQuad2] } },
    { createTransaction: recording.createTransaction },
  );

  expect(recording.lastCommitContext()?.importMode).toStrictEqual("replace");
});

test("commit rejects without a handler and keeps buffered changes for retry", async () => {
  const options: TransactionOptions = {};
  const transaction = new Transaction(options);
  transaction.addQuad(fixtureQuad1);
  transaction.delete(fixtureQuad2);

  await expect(transaction.commit()).rejects.toThrow(/commit.*fallbackCommit/i);

  const inserted: rdfjs.Quad[] = [];
  const deleted: rdfjs.Quad[] = [];
  options.fallbackCommit = (patch) => {
    inserted.push(...patch.insertions);
    deleted.push(...patch.deletions);
    return Promise.resolve();
  };
  await transaction.commit();
  expect(inserted).toEqual([fixtureQuad1]);
  expect(deleted).toEqual([fixtureQuad2]);
});
