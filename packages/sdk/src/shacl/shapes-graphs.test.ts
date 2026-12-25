import { expect, test } from "bun:test";
import { MemoryStore } from "@wazootech/sparql-engine";
import { InvalidShapesError, ShaclViolationError } from "./shacl-errors.ts";
import { turtle } from "./shacl-test-helpers.ts";
import { createRdfjsShaclSource } from "./shacl-source.ts";
import { validateWrite } from "./validate-write.ts";
import { SHAPES_GRAPH, SHAPES_GRAPHS } from "./vocabulary.ts";

const [OLD, NEW] = SHAPES_GRAPHS as [string, string];
const NAMED = `:Named sh:targetClass :Person ; sh:property :Name .
  :Name sh:path :name ; sh:minCount 1 .`;
const AGED = `:Aged sh:targetClass :Person ; sh:property :Age .
  :Age sh:path :age ; sh:minCount 1 .`;
const at = (graph: string, text: string) => `<${graph}> { ${text} }`;

/** outcome says which properties a write breaks; none when it is fine. */
async function outcome(stored: string, add: string, remove = "") {
  const store = new MemoryStore(turtle(stored));
  try {
    await validateWrite({
      patch: { insertions: turtle(add), deletions: turtle(remove) },
      source: createRdfjsShaclSource(store),
    });
    return [];
  } catch (error) {
    if (!(error instanceof ShaclViolationError)) throw error;
    return error.violations.map(({ path }) => path?.split("/").pop()).sort();
  }
}

test("the older address is still the one to write", () => {
  expect(SHAPES_GRAPH).toBe("https://wazoo.dev/ns/worlds#shapes");
  expect([OLD, NEW]).toEqual([
    SHAPES_GRAPH,
    "https://schema.wazoo.dev/ShapesGraph",
  ]);
});

test("shapes stored at either address, or at both, are all enforced", async () => {
  const bob = ":bob a :Person .";
  expect(await outcome(at(OLD, NAMED), bob)).toEqual(["name"]);
  expect(await outcome(at(NEW, NAMED), bob)).toEqual(["name"]);
  const both = `${at(OLD, NAMED)} ${at(NEW, AGED)}`;
  expect(await outcome(both, bob)).toEqual(["age", "name"]);
  expect(await outcome(both, ':bob a :Person ; :name "B" .')).toEqual(["age"]);
});

test("shapes that arrive at either address are checked with their write", async () => {
  for (const graph of [OLD, NEW]) {
    const write = `${at(graph, NAMED)} :bob a :Person .`;
    expect(await outcome("", write)).toEqual(["name"]);
  }
});

test("the same shapes at both addresses count once, until both are gone", async () => {
  const both = `${at(OLD, NAMED)} ${at(NEW, NAMED)}`;
  const bob = ":bob a :Person .";
  expect(await outcome(both, bob)).toEqual(["name"]);
  expect(await outcome(both, bob, at(OLD, NAMED))).toEqual(["name"]);
  expect(await outcome(both, bob, at(NEW, NAMED))).toEqual(["name"]);
  expect(await outcome(both, bob, both)).toEqual([]);
});

test("shapes that contradict each other are refused, as in one graph", async () => {
  const other = at(NEW, ":Name sh:minCount 2 .");
  const error = await outcome(at(OLD, NAMED), other).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(InvalidShapesError);
  expect(String(error)).toContain("sh:minCount is set more than once");
  const both = `${at(OLD, NAMED)} ${other}`;
  expect(await outcome(both, ":x :y :z .", other)).toEqual([]);
});

test("a fact at either address is not data", async () => {
  const bob = ":bob a :Person .";
  for (const graph of [OLD, NEW]) {
    expect(await outcome(at(OLD, NAMED), at(graph, bob))).toEqual([]);
    // Neither does a name stored there count as a name.
    const stored = `${at(OLD, NAMED)} ${at(graph, ':bob :name "B" .')}`;
    expect(await outcome(stored, bob)).toEqual(["name"]);
  }
});
