import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "n3";
import { AsyncQuadStream } from "./async-quad-stream.ts";

const { namedNode, quad } = DataFactory;
const quads = ["a", "b", "c", "d"].map((name) =>
  quad(namedNode(`urn:${name}`), namedNode("urn:p"), namedNode("urn:o")),
);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** opened is a stream with a count of the quads it asked its source for. */
function opened(highWaterMark?: number) {
  const count = { asked: 0, ended: false, aborted: false };
  const got: rdfjs.Quad[] = [];
  const stream = new AsyncQuadStream(
    async function* (signal) {
      signal.addEventListener("abort", () => (count.aborted = true));
      for (const item of quads) {
        count.asked++;
        yield item;
      }
    },
    { highWaterMark },
  );
  stream.on("end", () => (count.ended = true));
  return { stream, got, count };
}

/** pausing pauses the stream each time that it has given another `size` quads. */
function pausing(size: number, highWaterMark?: number) {
  const it = opened(highWaterMark);
  it.stream.on("data", (item: rdfjs.Quad) => {
    it.got.push(item);
    if (it.got.length % size === 0) it.stream.pause();
  });
  return it;
}

test("a paused stream asks its source for nothing more until resume", async () => {
  const { stream, got, count } = pausing(2);
  await settle();
  expect([got.length, count.asked, count.ended]).toEqual([2, 2, false]);
  expect(stream.resume()).toBe(stream);
  await settle();
  expect(got).toEqual(quads);
  // The end is told only after another resume, like in Node.js.
  expect([count.asked, count.ended]).toEqual([4, false]);
  stream.resume();
  await settle();
  expect(count.ended).toBe(true);
});

test("a stream that is paused before it starts opens no source", async () => {
  const { stream, got, count } = pausing(10);
  stream.pause();
  await settle();
  expect(count.asked).toBe(0);
  stream.resume();
  await settle();
  expect([got.length, count.ended]).toEqual([4, true]);
});

test("pause and resume in the same tick lose and repeat nothing", async () => {
  const { stream, got, count } = opened();
  stream.on("data", (item: rdfjs.Quad) => {
    got.push(item);
    stream.pause();
    stream.resume();
  });
  await settle();
  expect(got).toEqual(quads);
  expect(count.ended).toBe(true);
});

test("a source that cannot wait is read on, and its quads are kept", async () => {
  const { stream, got, count } = pausing(1, Infinity);
  await settle();
  expect([got.length, count.asked, count.ended]).toEqual([1, 4, false]);
  for (let resumed = 1; resumed < 4; resumed++) {
    stream.resume();
    await settle();
    expect([got.length, count.ended]).toEqual([resumed + 1, false]);
  }
  expect(got).toEqual(quads);
  stream.resume();
  await settle();
  expect(count.ended).toBe(true);
});

test("the end waits for resume too", async () => {
  const { stream, got, count } = pausing(4, Infinity);
  await settle();
  expect([got.length, count.ended]).toEqual([4, false]);
  stream.resume();
  await settle();
  expect(count.ended).toBe(true);
});

test("destroy closes a paused stream, and resume does nothing after it", async () => {
  const { stream, got, count } = pausing(1);
  await settle();
  stream.destroy();
  stream.resume();
  await settle();
  expect([got.length, count.asked, count.ended]).toEqual([1, 1, false]);
  expect(count.aborted).toBe(true);
});

test("resume leaves pull mode as it is", async () => {
  const { stream, count } = opened(2);
  stream.on("readable", () => {});
  await settle();
  stream.pause();
  stream.resume();
  await settle();
  expect(count.asked).toBe(2);
  expect(stream.read()).toEqual(quads[0]);
});

test("a quad that arrives around resume keeps its turn", async () => {
  // How far the resumed stream is when the last quad arrives.
  for (const steps of [0, 1, 2, 3, 4]) {
    let arrive = () => {};
    const last = new Promise<void>((resolve) => (arrive = resolve));
    const stream = new AsyncQuadStream(
      async function* () {
        yield* quads.slice(0, 3);
        await last;
        yield quads[3]!;
      },
      { highWaterMark: Infinity },
    );
    const got: rdfjs.Quad[] = [];
    stream.on("data", (item: rdfjs.Quad) => {
      got.push(item);
      stream.pause();
    });
    await settle();
    arrive();
    for (let step = 0; step < steps; step++) await Promise.resolve();
    for (let resumed = 1; resumed < 4; resumed++) {
      stream.resume();
      await settle();
      expect(got).toEqual(quads.slice(0, resumed + 1));
    }
  }
});

test("pause does not hold back the end in pull mode", async () => {
  const { stream, count } = opened();
  stream.on("readable", () => {
    while (stream.read() !== null);
  });
  stream.pause();
  await settle();
  expect(count.ended).toBe(true);
});
