import assert from "node:assert/strict";
import { test } from "node:test";
import type { Quad } from "@rdfjs/types";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { CloudflareWorldsSdkOptions } from "@/cloudflare/create-cloudflare-sdk.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  disagreements,
  EX,
  fact,
  holdBatch,
  importOf,
  openWorld,
  withD1,
} from "./provenance-test-helpers.ts";

const COLORS = ["red", "blue", "green", "white"] as const;
const color = (value: string): Quad => fact("car", "color", value);
const names = new Map(COLORS.map((name) => [hashQuad(color(name)), name]));

type World = Awaited<ReturnType<typeof openWorld>>;
type Write = (sdk: World["sdk"]) => Promise<unknown>;

const add =
  (...values: string[]): Write =>
  (sdk) =>
    sdk.import(importOf(values.map(color)));
const replace =
  (...values: string[]): Write =>
  (sdk) =>
    sdk.import(importOf(values.map(color), { mode: "replace" }));
const update =
  (query: string): Write =>
  (sdk) =>
    sdk.sparql({ query: `PREFIX ex: <${EX}> ${query}` });
const drop = (value: string) =>
  update(`DELETE DATA { ex:car ex:color "${value}" }`);
const correct = (from: string, to: string) =>
  update(
    `DELETE { ?s ex:color "${from}" } INSERT { ?s ex:color "${to}" } WHERE { ?s ex:color "${from}" }`,
  );

/** history lists a world's records as text, oldest first: "write blue < red" replaced red. */
async function history({ store }: World): Promise<string[]> {
  return (await store.list()).map(
    ({ type, quadId, supersedesQuadId: old }) =>
      `${type} ${names.get(quadId)}${old ? ` < ${names.get(old)}` : ""}`,
  );
}

/** overlap plans `late`, lets `early` commit first, and only then sends `late`'s batch. */
async function overlap(
  substrate: TestD1,
  [late, early]: [Write, Write],
  options: Partial<CloudflareWorldsSdkOptions> = {},
): Promise<string[]> {
  const { database, reached, release } = holdBatch(substrate.database);
  const first = await openWorld(substrate, options);
  const second = await openWorld(substrate, { ...options, database });
  const pending = late(second.sdk);
  await Promise.race([reached, pending]);
  await early(first.sdk);
  release();
  await pending;
  assert.deepEqual(await disagreements(substrate), []);
  return await history(first);
}

const CASES: Record<
  string,
  { stored?: string[]; writes: [late: Write, early: Write]; expected: string[] }
> = {
  "two imports of one new fact leave one write record": {
    writes: [add("red"), add("red")],
    expected: ["write red"],
  },
  "an import records only the facts another one has not added yet": {
    writes: [add("red", "blue"), add("red")],
    expected: ["write red", "write blue"],
  },
  "a delete records a fact that was added after it was planned": {
    writes: [drop("red"), add("red")],
    expected: ["write red", "remove red"],
  },
  "two deletes of one fact leave one remove record": {
    stored: ["red"],
    writes: [drop("red"), drop("red")],
    expected: ["write red", "remove red"],
  },
  "an import that adds nothing has no record when its fact is deleted": {
    stored: ["red"],
    writes: [add("red", "blue"), drop("red")],
    expected: ["write red", "remove red", "write blue"],
  },
  "a replace import replaces what the one before it wrote": {
    stored: ["red"],
    writes: [replace("blue"), replace("green")],
    expected: [
      "write red",
      "remove red",
      "write green < red",
      "remove green",
      "write blue < green",
    ],
  },
  "a replace import removes a fact that was added after it was planned": {
    stored: ["red"],
    writes: [replace("red"), add("blue")],
    expected: ["write red", "write blue", "remove blue"],
  },
  "a replace import writes a kept fact that was deleted after it was planned": {
    stored: ["red"],
    writes: [replace("red"), drop("red")],
    expected: ["write red", "remove red", "write red"],
  },
  "two corrections of one value to another leave one of each record": {
    stored: ["red"],
    writes: [correct("red", "blue"), correct("red", "blue")],
    expected: ["write red", "remove red", "write blue < red"],
  },
  "a correction links only to a value it took out itself": {
    stored: ["red"],
    writes: [correct("red", "green"), correct("red", "blue")],
    expected: ["write red", "remove red", "write blue < red", "write green"],
  },
};

for (const worldId of [undefined, "world-a"]) {
  for (const [name, { stored, writes, expected }] of Object.entries(CASES)) {
    test(`provenance: ${name} (${worldId ?? "unscoped"})`, () =>
      withD1(async (substrate) => {
        if (stored) {
          await add(...stored)((await openWorld(substrate, { worldId })).sdk);
        }
        const actual = await overlap(substrate, writes, { worldId });
        assert.deepEqual(actual, expected);
      }));
  }
}

test("provenance: imports of one new fact sent at the same time leave one write record", () =>
  withD1(async (substrate) => {
    const worlds = [await openWorld(substrate), await openWorld(substrate)];
    for (const value of COLORS) {
      await Promise.all(worlds.map(({ sdk }) => add(value)(sdk)));
    }
    assert.deepEqual(
      await history(worlds[0]!),
      COLORS.map((value) => `write ${value}`),
    );
  }));

test("provenance: overlapping writes of one fact in two worlds don't see each other", () =>
  withD1(async (substrate) => {
    const { database, reached, release } = holdBatch(substrate.database);
    const a = await openWorld(substrate, { worldId: "world-a", database });
    const b = await openWorld(substrate, { worldId: "world-b" });
    await add("white")(b.sdk);
    const pending = replace("red")(a.sdk);
    await reached;
    await replace("red")(b.sdk);
    release();
    await pending;
    assert.deepEqual(await history(a), ["write red"]);
    assert.deepEqual(await history(b), [
      "write white",
      "remove white",
      "write red < white",
    ]);
  }));

test("provenance: overlapping writes leave inferred facts without records", () =>
  withD1(async (substrate) => {
    const options = { inference: { enabled: true } };
    const type = (name: string) =>
      `ex:car <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> ex:${name}`;
    const seeded = await openWorld(substrate, options);
    await update(
      `INSERT DATA { ex:Car <http://www.w3.org/2000/01/rdf-schema#subClassOf> ex:Vehicle . ${type("Car")} }`,
    )(seeded.sdk);
    const before = await seeded.store.list();
    assert.equal(before.length, 2);

    // The world infers that the car is a vehicle. Now two requests state it, and
    // one takes it back after another has stated it again.
    const state = update(`INSERT DATA { ${type("Vehicle")} }`);
    const retract = update(`DELETE DATA { ${type("Vehicle")} }`);
    const run = async (late: Write, early: Write) => {
      const { database, reached, release } = holdBatch(substrate.database);
      const held = await openWorld(substrate, { ...options, database });
      const pending = late(held.sdk);
      await reached;
      await early(seeded.sdk);
      release();
      await pending;
      const records = (await seeded.store.list()).slice(before.length);
      const { rows } = await substrate.connection.execute<{ derived: number }>({
        sql: "SELECT derived FROM quads WHERE o = ? AND s = ?",
        args: [`${EX}Vehicle`, `${EX}car`],
      });
      return {
        records: records.map((record) => record.type),
        derived: rows.map((row) => Number(row.derived)),
      };
    };
    assert.deepEqual(await run(state, state), {
      records: ["write"],
      derived: [0],
    });
    assert.deepEqual(await run(retract, retract), {
      records: ["write", "remove"],
      derived: [1],
    });
  }));
