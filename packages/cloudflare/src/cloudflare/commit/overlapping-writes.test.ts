import assert from "node:assert/strict";
import { test } from "node:test";
import { ShaclViolationError } from "@wazootech/worlds-sdk/shacl";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { holdBatch } from "@/cloudflare/provenance/provenance-test-helpers.ts";
import {
  dataRows,
  openWorld,
  withD1,
} from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { OLD_SHAPES_GRAPH } from "@/cloudflare/shacl/shapes-graph.ts";

type World = Awaited<ReturnType<typeof openWorld>>;
type Options = NonNullable<Parameters<typeof openWorld>[1]>;
type Write = (world: World) => Promise<unknown>;

const insert =
  (data: string): Write =>
  (world) =>
    world.update(`INSERT DATA { ${data} }`);
const remove =
  (data: string): Write =>
  (world) =>
    world.update(`DELETE DATA { ${data} }`);
const shapes =
  (text: string): Write =>
  (world) =>
    world.addShapes(text);

const ONE_NAME = `
  ex:OneName a sh:NodeShape ; sh:targetClass ex:Person ; sh:property ex:Name .
  ex:Name sh:path ex:name ; sh:maxCount 1 .
`;

/** overlap plans `late`, lets `early` commit first, and only then sends `late`'s batch. */
async function overlap(
  d1: TestD1,
  late: Write,
  early: Write,
  options: Options = {},
): Promise<void> {
  const { database, reached, release } = holdBatch(d1.database);
  const first = await openWorld(d1, options);
  const second = await openWorld({ ...d1, database }, options);
  const pending = late(second);
  // The failure is asserted by the caller, after the early write.
  pending.catch(() => {});
  await Promise.race([reached, pending]);
  await early(first);
  release();
  await pending;
}

for (const worldId of [undefined, "world-a"]) {
  const scope = worldId ?? "unscoped";

  test(`two writes that break a shape together: the later one is refused (${scope})`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, { worldId });
      await world.addShapes(ONE_NAME);
      await world.importTurtle("ex:bo a ex:Person .");
      await assert.rejects(
        overlap(d1, insert('ex:bo ex:name "B"'), insert('ex:bo ex:name "A"'), {
          worldId,
        }),
        ShaclViolationError,
      );
      assert.deepEqual(
        await dataRows(d1),
        ["bo type Person", "bo name A"].sort(),
      );
    }));

  test(`an inferred fact is there when its two premises arrive together (${scope})`, () =>
    withD1(async (d1) => {
      const options = { worldId, inference: { enabled: true } };
      await overlap(
        d1,
        insert("ex:rex a ex:Dog"),
        insert("ex:Dog rdfs:subClassOf ex:Animal"),
        options,
      );
      assert.ok((await dataRows(d1)).includes("rex type Animal"));
    }));
}

test("an inferred fact goes when its two premises are taken out together", () =>
  withD1(async (d1) => {
    const options = { inference: { enabled: true } };
    const world = await openWorld(d1, options);
    // Either class makes rex an animal, so each delete alone leaves the fact.
    await world.importTurtle(`
      ex:Dog rdfs:subClassOf ex:Animal . ex:Pet rdfs:subClassOf ex:Animal .
      ex:rex a ex:Dog , ex:Pet .
    `);
    await overlap(
      d1,
      remove("ex:rex a ex:Dog"),
      remove("ex:rex a ex:Pet"),
      options,
    );
    assert.ok(!(await dataRows(d1)).includes("rex type Animal"));
  }));

test("a write that overlaps the world's first shapes is checked against them", () =>
  withD1(async (d1) => {
    await assert.rejects(
      overlap(
        d1,
        insert('ex:bo a ex:Person ; ex:name "A", "B"'),
        shapes(ONE_NAME),
      ),
      ShaclViolationError,
    );
    assert.deepEqual(await dataRows(d1), []);
  }));

test("a write that brings the first shapes is checked with a fact it overlaps", () =>
  withD1(async (d1) => {
    await assert.rejects(
      overlap(
        d1,
        (world) =>
          world.update(
            `INSERT DATA { ex:bo a ex:Person ; ex:name "B" . GRAPH <${OLD_SHAPES_GRAPH}> { ${ONE_NAME} } }`,
          ),
        insert('ex:bo ex:name "A"'),
      ),
      ShaclViolationError,
    );
    assert.deepEqual(await dataRows(d1), ["bo name A"]);
  }));
