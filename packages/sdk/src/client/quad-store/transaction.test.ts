import { describe, expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { MemoryStore } from "@wazootech/sparql-engine";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { Patch } from "./patch.ts";
import { createRdfjsStoreCommitHandler } from "./rdfjs-store-commit-handler.ts";
import { type ImportEvents, Transaction } from "./transaction.ts";

const { blankNode, literal, namedNode, quad } = DataFactory;
const alice = namedNode("urn:alice");
const likes = namedNode("urn:likes");
const fact = quad(alice, likes, literal("sailing"));

/** sameFact is equal to `fact` but another object, as a second operation parses it. */
const sameFact = quad(alice, likes, literal("sailing"));

type Edit = (transaction: Transaction) => unknown;
const add: Edit = (transaction) => transaction.add(fact);
const remove: Edit = (transaction) => transaction.delete(sameFact);

/** commitOver runs the edits in one transaction over a store that holds `initial`. */
async function commitOver(
  initial: rdfjs.Quad[],
  edits: Edit[],
): Promise<{ stored: boolean; patches: Patch[] }> {
  const store = new MemoryStore();
  for (const item of initial) store.addQuad(item);
  const patches: Patch[] = [];
  const apply = createRdfjsStoreCommitHandler(store);
  const transaction = new Transaction({
    commit: async (patch, context) => {
      patches.push(patch);
      await apply(patch, context);
    },
  });
  for (const edit of edits) edit(transaction);
  await transaction.commit();
  return { stored: store.size === 1, patches };
}

describe("Transaction keeps the last operation on a fact", () => {
  const cases: Array<[string, Edit[], boolean]> = [
    ["insert then delete", [add, remove], false],
    ["delete then insert", [remove, add], true],
    ["insert, delete, insert", [add, remove, add], true],
    ["delete, insert, delete", [remove, add, remove], false],
    ["insert twice, then delete", [add, add, remove], false],
    ["delete twice, then insert", [remove, remove, add], true],
  ];
  for (const [name, edits, expected] of cases) {
    for (const [state, initial] of [
      ["stored", [sameFact]],
      ["not stored", []],
    ] as const) {
      test(`${name}, fact ${state}`, async () => {
        const { stored } = await commitOver([...initial], edits);
        expect(stored).toBe(expected);
      });
    }
  }

  test("a fact is never in both halves of the patch", async () => {
    const { patches } = await commitOver([], [add, remove, add]);
    expect(patches).toStrictEqual([{ insertions: [fact], deletions: [] }]);
  });
});

test("Transaction keeps facts that differ in one term apart", async () => {
  const variants = [
    quad(alice, likes, literal("sailing", "en")),
    quad(alice, likes, literal("sailing", namedNode("urn:type"))),
    quad(alice, likes, namedNode("sailing")),
    quad(alice, likes, blankNode("sailing")),
    quad(alice, likes, literal("sailing"), namedNode("urn:graph")),
    quad(alice, namedNode("urn:sells"), literal("sailing")),
    quad(namedNode("urn:bob"), likes, literal("sailing")),
    quad(alice, likes, quad(alice, likes, literal("sailing"))),
  ];
  const { patches } = await commitOver(
    [],
    [(transaction) => transaction.addQuads(variants), remove],
  );
  expect(patches[0]!.insertions).toStrictEqual(variants);
  expect(patches[0]!.deletions).toStrictEqual([sameFact]);
});

test("Transaction keeps the order of bulk and stream operations", async () => {
  const source = new MemoryStore();
  source.addQuad(fact);
  const patches: Patch[] = [];
  const transaction = new Transaction({
    commit: (patch) => {
      patches.push(patch);
      return Promise.resolve();
    },
  });
  /** commitAfter runs a bulk edit, then a stream edit, and commits both. */
  const commitAfter = async (bulk: Edit, stream: () => ImportEvents) => {
    bulk(transaction);
    await new Promise((resolve) => stream().once("end", resolve));
    await transaction.commit();
    return patches.pop()!;
  };
  const addAll: Edit = (target) => target.addQuads([sameFact]);
  const removeAll: Edit = (target) => target.removeQuads([sameFact]);

  const imported = await commitAfter(removeAll, () =>
    transaction.import(source.match()),
  );
  expect(imported).toStrictEqual({ insertions: [fact], deletions: [] });

  const removals = [
    () => transaction.remove(source.match()),
    () => transaction.removeMatches((...terms) => source.match(...terms)),
  ];
  for (const removal of removals) {
    const removed = await commitAfter(addAll, removal);
    expect(removed).toStrictEqual({ insertions: [], deletions: [fact] });
  }
});

test("Transaction exposes stream errors on the original completion handle", () => {
  const source = new MemoryStore().match();
  const completion = new Transaction({}).import(source);
  const failure = new Error("stream failed");
  const errors: unknown[] = [];
  completion.once("error", (error: unknown) => errors.push(error));
  source.emit("error", failure);
  expect(errors).toStrictEqual([failure]);
  expect(completion).toBe(source);
});

test("Transaction commits nothing after a rollback", async () => {
  const { patches } = await commitOver(
    [],
    [add, remove, (transaction) => transaction.rollback()],
  );
  expect(patches).toStrictEqual([]);
});
