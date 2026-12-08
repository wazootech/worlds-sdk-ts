import { expect, test } from "bun:test";
import { turtle } from "./shacl-test-helpers.ts";
import { TripleIndex } from "./triple-index.ts";

test("a fact in two graphs is one fact, and is found by subject or object", () => {
  const quads = turtle(':a :p :b ; :q "1", 1 . :g { :a :p :b }');
  const index = new TripleIndex(quads);
  const [fact] = quads;
  expect(index.size).toBe(3);
  expect(index.find(fact!.subject)).toHaveLength(3);
  expect(index.find(null, null, fact!.object)).toEqual([fact!]);
  expect(index.match(fact!.subject, fact!.predicate, fact!.object).size).toBe(
    1,
  );

  index.delete(quads.at(-1)!);
  expect(index.has(fact!)).toBe(false);
  expect(index.find(fact!.subject)).toHaveLength(2);
});

test("literals that differ only in direction are different facts", () => {
  const quads = turtle(':a :p "x"@en--ltr, "x"@en--rtl, "x"@en .');
  expect(quads).toHaveLength(3);
  expect(new TripleIndex(quads).size).toBe(3);
});
