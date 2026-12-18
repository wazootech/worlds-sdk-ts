// Type-level checks: these calls must compile (bun check), and run as a test.
import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "n3";
import { AsyncQuadStream } from "./async-quad-stream.ts";

const { namedNode, quad } = DataFactory;
const item = quad(namedNode("urn:s"), namedNode("urn:p"), namedNode("urn:o"));

/** wrongListeners must not compile; it is never called. */
export function wrongListeners(stream: AsyncQuadStream): void {
  // @ts-expect-error a data listener receives a quad, not a string
  stream.on("data", (q: string) => q);
  // @ts-expect-error an end listener receives no quad
  stream.once("end", (q: rdfjs.Quad) => q);
  // @ts-expect-error an error listener receives an Error, not a quad
  stream.prependListener("error", (q: rdfjs.Quad) => q);
}

test("listener arguments are typed for every listener method", async () => {
  const stream: AsyncQuadStream = new AsyncQuadStream(() => [item]);
  const seen: string[] = [];
  const onData = (q: rdfjs.Quad) => seen.push(`on ${q.subject.value}`);
  stream.once("data", (q) => seen.push(`once ${q.subject.value}`));
  stream.on("data", onData);
  stream.addListener("data", (q) => seen.push(`add ${q.object.value}`));
  stream.prependListener("data", (q) => seen.push(`pre ${q.subject.value}`));
  stream.prependOnceListener("error", (error) => seen.push(error.message));
  stream.off("data", onData);
  stream.removeListener("error", (error) => seen.push(error.message));
  stream.on("custom", (...args: unknown[]) => seen.push(String(args.length)));
  await new Promise<void>((resolve) => stream.once("end", resolve));
  const rdfjsStream: rdfjs.Stream<rdfjs.Quad> = stream;
  expect(rdfjsStream).toBe(stream);
  expect(seen).toEqual(["pre urn:s", "once urn:s", "add urn:o"]);
});
