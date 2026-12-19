/** The code the browser pages run. run.ts bundles it and calls `worldsTests`. */
import { DataFactory } from "@wazootech/sparql-engine";
import {
  checkConcurrentWriters,
  checkHistoryAgrees,
  type ParityReport,
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
  writeRandomCommits,
} from "@wazootech/worlds-sdk/testing";
import { createSubject } from "@/indexeddb/provenance/idb-provenance-subject.ts";
import { createIndexeddbWorldsSdk } from "@/indexeddb/sdk/create-indexeddb-sdk.ts";
import { DB_VERSION } from "@/indexeddb/schema.ts";
import { eraseSteps } from "./erase-steps.ts";

const { namedNode, literal, quad } = DataFactory;

const fact = (value: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(value));

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

const openSdk = (dbName: string) =>
  createIndexeddbWorldsSdk({ dbName, provenance: { enabled: true } });

/** worldsTests are the steps run.ts drives. Each returns what went wrong, unless it says otherwise. */
const worldsTests = {
  suites: async () => {
    const create = async () => (await createSubject()).subject;
    const options = { create, randomCommits: 60 };
    return [
      ...failures(await runProvenanceConformanceSuite(options)),
      ...failures(await runHistoryConformanceSuite(options)),
    ];
  },

  connections: async (dbName: string) => {
    const subjects = [];
    for (let i = 0; i < 4; i++) {
      subjects.push((await createSubject(dbName)).subject);
    }
    return await checkConcurrentWriters(subjects);
  },

  startHistory: async (dbName: string) => {
    await (await createSubject(dbName)).subject.startHistory();
    return [];
  },

  write: async (dbName: string, seed: number) => {
    await writeRandomCommits((await createSubject(dbName)).subject, seed, 30);
    return [];
  },

  historyAgrees: async (dbName: string) =>
    await checkHistoryAgrees((await createSubject(dbName)).subject),

  ...eraseSteps,

  importFact: async (dbName: string, value: string) => {
    const sdk = await openSdk(dbName);
    await sdk.import({ source: { kind: "quads", quads: [fact(value)] } });
    return [];
  },

  /** values returns the stored values, not failures. */
  values: async (dbName: string) => {
    const { store } = await createSubject(dbName);
    return (await store.getQuads()).map((q) => q.object.value).sort();
  },

  /** openNewer opens the database one version up, as a later release would. */
  openNewer: (dbName: string) =>
    new Promise<string[]>((resolve) => {
      const request = indexedDB.open(dbName, DB_VERSION + 1);
      request.onsuccess = () => {
        request.result.close();
        resolve([]);
      };
      request.onerror = () => resolve([String(request.error)]);
      setTimeout(
        () => resolve(["a tab that is still open blocks the upgrade"]),
        5_000,
      );
    }),
};

/** WorldsTests is what the page offers run.ts. */
export type WorldsTests = typeof worldsTests;

Object.assign(globalThis, { worldsTests });
