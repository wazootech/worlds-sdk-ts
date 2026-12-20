/** The steps of the cases where tabs erase while others write. */
import { DataFactory } from "@wazootech/sparql-engine";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import {
  checkHistoryAgrees,
  writeRandomCommits,
} from "@wazootech/worlds-sdk/testing";
import type { TextSplitterInterface } from "@wazootech/worlds-sdk/search-index/quad-chunker";
import { IdbHistory } from "@/indexeddb/provenance/idb-history.ts";
import { createSubject } from "@/indexeddb/provenance/idb-provenance-subject.ts";

const { namedNode, literal, quad } = DataFactory;

/** doomed are facts the erasing tabs erase and no tab writes again. */
const doomed = ["removed", "stored"].map((value) =>
  quad(namedNode("urn:doomed"), namedNode("urn:p"), literal(value)),
);

/** wholeText makes one chunk of each text. */
const wholeText: TextSplitterInterface = {
  createDocuments: (texts, metadatas) =>
    Promise.resolve(
      texts.map((pageContent, i) => ({
        pageContent,
        metadata: metadatas?.[i] ?? {},
      })),
    ),
};

const open = (dbName: string) => createSubject(dbName, wholeText);

/** checkWhole says where something is left of a fact that is otherwise gone. */
async function checkWhole(dbName: string): Promise<string[]> {
  const { store, chunkStore, subject } = await open(dbName);
  const problems = await checkHistoryAgrees(subject);
  const stored = new Set((await store.getQuads()).map(hashQuad));
  const recorded = new Set((await subject.records()).map((r) => r.quadId));
  for (const { value, quad_id } of await chunkStore.getAllChunks()) {
    if (!stored.has(quad_id)) problems.push(`a chunk of ${value} is left`);
  }
  for (const [id, { object }] of await new IdbHistory(store).removedQuads()) {
    if (!recorded.has(id)) problems.push(`text of ${object.value} is left`);
  }
  return problems;
}

/** eraseSteps are the steps run.ts drives. Each returns what went wrong. */
export const eraseSteps = {
  /** storeDoomed starts history and leaves one doomed fact stored and one removed. */
  storeDoomed: async (dbName: string) => {
    const { subject } = await open(dbName);
    await subject.startHistory();
    await subject.commit({ insertions: doomed, deletions: [] });
    await subject.commit({ insertions: [], deletions: [doomed[0]!] });
    return [];
  },

  /** writeIndexed makes random commits that also write search chunks. */
  writeIndexed: async (dbName: string, seed: number) => {
    await writeRandomCommits((await open(dbName)).subject, seed, 120);
    return [];
  },

  /** eraseOften erases the doomed facts, then facts other tabs wrote, and reads the state after each. */
  eraseOften: async (dbName: string, seed: number) => {
    const { subject } = await open(dbName);
    await subject.erase(doomed);
    const seen = new Map<string, (typeof doomed)[number]>();
    for (let step = 0; step < 40; step++) {
      for (const fact of await subject.storedQuads()) {
        seen.set(hashQuad(fact), fact as (typeof doomed)[number]);
      }
      // Half of them each time, so a commit often writes a fact being erased.
      const facts = [...seen.values()];
      await subject.erase(facts.filter((_, i) => (i + step + seed) % 2 === 0));
      await subject.stateAt({ at: new Date().toISOString() });
    }
    return [];
  },

  checkWhole,

  /** checkErased is checkWhole, and no trace of the doomed facts either. */
  checkErased: async (dbName: string) => {
    const problems = await checkWhole(dbName);
    const { store, chunkStore, subject } = await open(dbName);
    const ids = new Set(doomed.map(hashQuad));
    const found = {
      quads: (await store.getQuads()).map(hashQuad),
      records: (await subject.records()).flatMap((r) => [
        r.quadId,
        r.supersedesQuadId ?? "",
      ]),
      text: [...(await new IdbHistory(store).removedQuads()).keys()],
      chunks: (await chunkStore.getAllChunks()).map((c) => c.quad_id),
    };
    for (const [place, held] of Object.entries(found)) {
      if (held.some((id) => ids.has(id))) {
        problems.push(`an erased fact is left in ${place}`);
      }
    }
    return problems;
  },
};
