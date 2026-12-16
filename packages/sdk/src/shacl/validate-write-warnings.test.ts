import { expect, test } from "bun:test";
import { violationsOf, warningsOf } from "./shacl-test-helpers.ts";

const PERSON = `
  :PersonShape a sh:NodeShape ; sh:targetClass :Person ;
    sh:property [ sh:path :name ; sh:minCount 1 ; sh:maxCount 1 ] .`;

test("only new warnings and info results are returned", async () => {
  const info = PERSON.replace(
    "sh:minCount 1",
    "sh:minCount 1 ; sh:severity sh:Info",
  );
  const add = ":a a :Person .";
  expect(await warningsOf({ shapes: info, add })).toEqual([
    "Info :a :name MinCount",
  ]);
  expect(
    await warningsOf({ shapes: info, stored: add, add: ":a a :Human ." }),
  ).toEqual([]);
  expect(
    await warningsOf({ shapes: PERSON, add: ':a a :Person ; :name "A" .' }),
  ).toEqual([]);
});

test("a write that adds no warning resolves with none", async () => {
  expect(await warningsOf({ add: ":a a :Person ." })).toEqual([]);
  expect(await warningsOf({ shapes: PERSON, addShapes: PERSON })).toEqual([]);
});

test("a write with a violation and a warning is refused with the violation", async () => {
  const shapes = `${PERSON}
    :Aged a sh:NodeShape ; sh:targetClass :Person ;
      sh:property [ sh:path :age ; sh:minCount 1 ; sh:severity sh:Warning ] .`;
  expect(await violationsOf({ shapes, add: ":a a :Person ." })).toEqual([
    ":a :name MinCount",
  ]);
});
