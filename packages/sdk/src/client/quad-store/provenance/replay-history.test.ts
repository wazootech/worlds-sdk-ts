import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { hashQuad } from "../hash-quad.ts";
import { HistoryUnavailableError } from "./history.ts";
import { replayHistory } from "./replay-history.ts";
import type { ProvenanceRecord } from "./provenance-store.ts";

const { quad, namedNode, literal, triple } = DataFactory;
const fact = (value: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(value));
const start = { startedAt: "2026-12-09T00:00:00.000Z" };
const at = (seconds: number) => `2026-12-09T00:00:0${seconds}.000Z`;

test("replayHistory - a record with no type is undone as a write", () => {
  const a = fact("a");
  const records: ProvenanceRecord[] = [
    { quadId: hashQuad(a), recordedAt: at(1), commitId: "c1" },
  ];
  const quads = replayHistory({
    stored: [a],
    records,
    removedQuads: new Map(),
    start,
    request: { at: at(0) },
  });
  expect(quads).toStrictEqual([]);
});

test("replayHistory - a removed fact whose text was not kept is unavailable", () => {
  const a = fact("a");
  const records: ProvenanceRecord[] = [
    { quadId: hashQuad(a), recordedAt: at(1), type: "remove", commitId: "c1" },
  ];
  expect(() =>
    replayHistory({
      stored: [],
      records,
      removedQuads: new Map(),
      start,
      request: { at: at(0) },
    }),
  ).toThrow(HistoryUnavailableError);
});

test("replayHistory - a stored fact with no ID stays in every past state", () => {
  const a = fact("a");
  const nested = quad(
    triple(namedNode("urn:s"), namedNode("urn:p"), literal("x")),
    namedNode("urn:said"),
    literal("y"),
  );
  const records: ProvenanceRecord[] = [
    { quadId: hashQuad(a), recordedAt: at(1), type: "write", commitId: "c1" },
  ];
  const quads = replayHistory({
    stored: [nested, a],
    records,
    removedQuads: new Map(),
    start,
    request: { at: at(0) },
  });
  expect(quads).toStrictEqual([nested]);
});

test("replayHistory - a state at the exact time of a commit includes it", () => {
  const a = fact("a");
  const records: ProvenanceRecord[] = [
    { quadId: hashQuad(a), recordedAt: at(1), type: "write", commitId: "c1" },
  ];
  const quads = replayHistory({
    stored: [a],
    records,
    removedQuads: new Map(),
    start,
    request: { at: at(1) },
  });
  expect(quads).toStrictEqual([a]);
});

test("replayHistory - records past the settled ones are undone whatever the request", () => {
  const [a, b] = [fact("a"), fact("b")];
  const records: ProvenanceRecord[] = [
    { quadId: hashQuad(a), recordedAt: at(1), type: "write", commitId: "c1" },
    { quadId: hashQuad(a), recordedAt: at(2), type: "remove", commitId: "c2" },
    { quadId: hashQuad(b), recordedAt: at(2), type: "write", commitId: "c2" },
  ];
  const quads = replayHistory({
    stored: [b],
    records,
    settled: 1,
    removedQuads: new Map([[hashQuad(a), a]]),
    start,
    request: { at: at(3) },
  });
  expect(quads).toStrictEqual([a]);
});
