import { expect, test } from "bun:test";
import { sameNquadsDataset } from "./same-nquads-dataset.ts";

test("sameNquadsDataset ignores line order and blank node labels", () => {
  const left = '_:a <urn:p> "x" .\n<urn:c> <urn:q> _:a .\n';
  const right = '<urn:c> <urn:q> _:z9 .\n_:z9 <urn:p> "x" .';
  expect(sameNquadsDataset(left, right)).toBe(true);
});

test("sameNquadsDataset reads labels inside triple terms", () => {
  const left =
    "_:r <urn:reifies> <<( _:a <urn:p> <urn:o> )>> .\n_:a <urn:q> _:r .";
  const right =
    "_:y <urn:q> _:x .\n_:x <urn:reifies> <<( _:y <urn:p> <urn:o> )>> .";
  expect(sameNquadsDataset(left, right)).toBe(true);
  // the inner blank node is the outer one in one document only
  const looped =
    "_:x <urn:reifies> <<( _:x <urn:p> <urn:o> )>> .\n_:y <urn:q> _:x .";
  expect(sameNquadsDataset(left, looped)).toBe(false);
});

test("sameNquadsDataset does not read `_:` inside a literal or IRI as a label", () => {
  const left = '<urn:s> <urn:p> "see _:a" .';
  expect(sameNquadsDataset(left, '<urn:s> <urn:p> "see _:b" .')).toBe(false);
  expect(
    sameNquadsDataset(
      "<urn:_:a> <urn:p> <urn:o> .",
      "<urn:_:b> <urn:p> <urn:o> .",
    ),
  ).toBe(false);
});

test("sameNquadsDataset tells blank node shapes apart", () => {
  const chain = "_:a <urn:p> _:b .\n_:b <urn:p> _:c .";
  const fork = "_:a <urn:p> _:b .\n_:a <urn:p> _:c .";
  expect(sameNquadsDataset(chain, fork)).toBe(false);
  // a two-cycle and two self-loops hold the same label-free lines
  const cycle = "_:a <urn:p> _:b .\n_:b <urn:p> _:a .";
  const loops = "_:a <urn:p> _:a .\n_:b <urn:p> _:b .";
  expect(sameNquadsDataset(cycle, loops)).toBe(false);
});

test("sameNquadsDataset looks past a blank node's direct neighbors", () => {
  // Every blank node has the same degree, and one round of coloring sees the
  // same lines in both: only the third hop tells "x" and "y" apart.
  const world = (first: string, second: string): string =>
    [
      '_:a <urn:t> "1" .',
      "_:a <urn:p> _:b .",
      "_:b <urn:p> _:c .",
      `_:c <urn:s> "${first}" .`,
      '_:d <urn:t> "2" .',
      "_:d <urn:p> _:e .",
      "_:e <urn:p> _:f .",
      `_:f <urn:s> "${second}" .`,
    ].join("\n");
  expect(sameNquadsDataset(world("x", "y"), world("x", "y"))).toBe(true);
  expect(sameNquadsDataset(world("x", "y"), world("y", "x"))).toBe(false);
});

test("sameNquadsDataset counts duplicate lines", () => {
  const once = "<urn:s> <urn:p> <urn:o> .";
  expect(sameNquadsDataset(once, `${once}\n${once}`)).toBe(false);
  expect(sameNquadsDataset("", "\n")).toBe(true);
});
