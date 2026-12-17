import assert from "node:assert/strict";
import test from "node:test";
import {
  dataRows,
  openWorld,
  PERSON_SHAPE,
  PREFIXES,
  withD1,
} from "./shacl-test-helpers.ts";

/** AGED asks for an age, but only as a warning. */
const AGED = `
  ex:AgedShape a sh:NodeShape ; sh:targetClass ex:Person ;
    sh:property [ sh:path ex:age ; sh:minCount 1 ; sh:severity sh:Warning ] .
`;

test("an import returns the warnings it adds, and is written", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(AGED);
    const result = await world.importTurtle(`ex:ann a ex:Person .`);
    assert.deepStrictEqual(
      result.warnings?.map(({ focusNode, constraint, severity }) => [
        focusNode,
        constraint,
        severity,
      ]),
      [["http://example.org/ann", "MinCount", "Warning"]],
    );
    assert.deepStrictEqual(await dataRows(d1), ["ann type Person"]);
  });
});

test("an import without new warnings has no warnings field", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(AGED);
    const result = await world.importTurtle(`ex:ann a ex:Person ; ex:age 4 .`);
    assert.strictEqual("warnings" in result, false);
    await world.importTurtle(`ex:bob a ex:Person .`);
    const again = await world.importTurtle(`ex:bob ex:nickname "B" .`);
    assert.strictEqual("warnings" in again, false);
  });
});

test("a world with checks off returns no warnings", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { shacl: { enabled: false } });
    await world.addShapes(AGED);
    const result = await world.importTurtle(`ex:ann a ex:Person .`);
    assert.strictEqual("warnings" in result, false);
  });
});

test("a violation still refuses an import that also has a warning", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE + AGED);
    await assert.rejects(() => world.importTurtle(`ex:ann a ex:Person .`), {
      name: "ShaclViolationError",
    });
    assert.deepStrictEqual(await dataRows(d1), []);
  });
});

test("an update returns the warnings it adds, with or without provenance", async () => {
  await withD1(async (d1) => {
    const { sdk, addShapes } = await openWorld(d1);
    await addShapes(AGED);
    const insert = (name: string) =>
      `${PREFIXES} INSERT DATA { ex:${name} a ex:Person }`;
    const plain = await sdk.sparql({ query: insert("ann") });
    assert.deepStrictEqual(
      plain.kind === "void" && plain.warnings?.map((w) => w.focusNode),
      ["http://example.org/ann"],
    );
    const named = await sdk.sparql({
      query: insert("bob"),
      provenance: { writer: "test" },
    });
    assert.deepStrictEqual(
      named.kind === "void" && named.warnings?.map((w) => w.focusNode),
      ["http://example.org/bob"],
    );
    const quiet = await sdk.sparql({
      query: `${PREFIXES} INSERT DATA { ex:bob ex:age 4 }`,
    });
    assert.deepStrictEqual(quiet, { kind: "void" });
  });
});
