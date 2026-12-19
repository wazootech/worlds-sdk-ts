import { expect, test } from "bun:test";
import { Store } from "n3";
import { WorldsSdk } from "./client.ts";
import { createMemoryWorldsSdk } from "../memory/mod.ts";
import { RdfjsQuadStore } from "../rdfjs/mod.ts";
import { HISTORY_OFF, type HistoryHandler } from "./quad-store/mod.ts";

const red = '<urn:car> <urn:color> "red" .';
const recolor =
  'DELETE { <urn:car> <urn:color> "red" } INSERT { <urn:car> <urn:color> "blue" } WHERE {}';

/** colors lists the color literals in a state. */
const colors = (response: { quads: { object: { value: string } }[] }) =>
  response.quads.map((quad) => quad.object.value);

test("WorldsSdk history - reads the state before a SPARQL update, then erases", async () => {
  const sdk = createMemoryWorldsSdk({
    provenance: { enabled: true },
    history: true,
  });
  expect((await sdk.historyStart())?.startedAt).toBeString();
  const { commitId: imported } = await sdk.import({
    source: {
      kind: "serialized",
      data: red,
      contentType: "application/n-quads",
    },
  });
  const [{ records }] = (await sdk.provenance({})).results;
  expect(imported).toBe(records[0]!.commitId!);
  await sdk.sparql({ query: recolor });
  expect(colors(await sdk.stateAt({ commitId: imported }))).toStrictEqual([
    "red",
  ]);
  expect(
    colors(await sdk.stateAt({ at: new Date().toISOString() })),
  ).toStrictEqual(["blue"]);

  const [current] = (await sdk.stateAt({ at: new Date().toISOString() })).quads;
  await sdk.erase({ quads: [current!] });
  expect((await sdk.provenance({})).results).toStrictEqual([]);
  expect((await sdk.search({ query: "blue" })).results ?? []).toStrictEqual([]);
  expect(colors(await sdk.stateAt({ commitId: imported }))).toStrictEqual([
    "red",
  ]);
});

test("WorldsSdk history - startHistory turns it on in a world that had it off", async () => {
  const sdk = createMemoryWorldsSdk({ provenance: { enabled: true } });
  expect(await sdk.historyStart()).toBeNull();
  const start = await sdk.startHistory();
  expect(await sdk.historyStart()).toStrictEqual(start);
  await sdk.stopHistory();
  expect(await sdk.historyStart()).toBeNull();
});

test("WorldsSdk history - every call fails the same way without a handler", async () => {
  const sdk = new WorldsSdk({});
  const calls = [
    () => sdk.startHistory(),
    () => sdk.historyStart(),
    () => sdk.stopHistory(),
    () => sdk.stateAt({ at: new Date().toISOString() }),
    () => sdk.erase({ quads: [] }),
  ];
  for (const call of calls) {
    await expect(call()).rejects.toThrow("History is not configured.");
  }
});

test("WorldsSdk history - the history option wins over the quad store", async () => {
  const start = { startedAt: "2026-12-09T00:00:00.000Z" };
  const history: HistoryHandler = {
    startHistory: () => Promise.resolve(start),
    stopHistory: () => Promise.resolve(),
    historyStart: () => Promise.resolve(start),
    stateAt: () => Promise.resolve({ quads: [] }),
    erase: () => Promise.resolve(),
  };
  const sdk = new WorldsSdk({
    quadStore: new RdfjsQuadStore({ store: new Store() }),
    history,
  });
  expect(await sdk.historyStart()).toStrictEqual(start);
});

test("WorldsSdk history - a quad store missing any history method is not used", async () => {
  const names = [
    "startHistory",
    "stopHistory",
    "historyStart",
    "stateAt",
    "erase",
  ] as const;
  for (const missing of names) {
    const quadStore = new RdfjsQuadStore({
      store: new Store(),
      provenance: { enabled: true },
    });
    Object.defineProperty(quadStore, missing, { value: undefined });
    const sdk = new WorldsSdk({ quadStore });
    await expect(sdk.historyStart()).rejects.toThrow(
      "History is not configured.",
    );
  }
});

test("WorldsSdk history - HISTORY_OFF rejects every call, naming provenance", async () => {
  const sdk = new WorldsSdk({ history: HISTORY_OFF });
  const calls = [
    () => sdk.startHistory(),
    () => sdk.historyStart(),
    () => sdk.stopHistory(),
    () => sdk.stateAt({ at: new Date().toISOString() }),
    () => sdk.erase({ quads: [] }),
  ];
  for (const call of calls) {
    await expect(call()).rejects.toThrow(
      /^History is not configured: turn on provenance\.$/,
    );
  }
});
