import assert from "node:assert/strict";
import test from "node:test";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import {
  createExactFilterWorld,
  fact,
  scoreAt,
} from "./exact-filter-test-helpers.ts";
import { LimitedVectorize } from "./limited-vectorize.ts";
import type { VectorizeIndexLike } from "./vector-search/mod.ts";

const times = <T>(count: number, make: (index: number) => T) =>
  Array.from({ length: count }, (_, index) => make(index));

/** nearer are facts closer to the query than any other, in a world that returns three. */
const nearer = times(110, (i) =>
  fact(i / 1000, "urn:near", "urn:near-p", "urn:near-g"),
);

const filters: Array<[string, Partial<SearchRequest>]> = [
  ["include subjects", { include: { subjects: ["urn:a", "urn:b", "urn:c"] } }],
  ["include a predicate", { include: { predicates: ["urn:p"] } }],
  ["include a graph", { include: { graphs: ["urn:g"] } }],
  ["exclude a subject", { exclude: { subjects: ["urn:near"] } }],
  ["exclude a predicate", { exclude: { predicates: ["urn:near-p"] } }],
  ["exclude a graph", { exclude: { graphs: ["urn:near-g"] } }],
  [
    "include and exclude",
    {
      include: { predicates: ["urn:p"], graphs: ["urn:g", "urn:near-g"] },
      exclude: { subjects: ["urn:near"] },
    },
  ],
];

test("a narrow filter finds facts that are far from the query", async () => {
  const world = await createExactFilterWorld([
    ...nearer,
    fact(3, "urn:c", "urn:p", "urn:g"),
    fact(1, "urn:a", "urn:p", "urn:g"),
    fact(2, "urn:b", "urn:p", "urn:g"),
  ]);
  try {
    for (const [name, filter] of filters) {
      assert.deepStrictEqual(
        (await world.search(filter)).map(([subject]) => subject),
        ["urn:a", "urn:b", "urn:c"],
        name,
      );
    }
    assert.deepStrictEqual(
      await world.search({ include: { subjects: ["urn:none"] } }),
      [],
    );
  } finally {
    await world.d1.dispose();
  }
});

test("every subject of a world can be searched by itself", async () => {
  const world = await createExactFilterWorld(
    times(60, (i) => fact(i, `urn:s${i}`)),
  );
  try {
    for (let i = 0; i < 60; i++) {
      const found = await world.search({
        include: { subjects: [`urn:s${i}`] },
      });
      assert.deepStrictEqual(found.length, 1, `urn:s${i}`);
      assert.deepStrictEqual(found[0]![0], `urn:s${i}`);
      // The same score the index gives.
      assert.ok(Math.abs(Number(found[0]![1]) - scoreAt(i)) < 1e-6);
    }
  } finally {
    await world.d1.dispose();
  }
});

test("a filter that leaves over 100 chunks runs on the index's nearest", async () => {
  const vectorize = new LimitedVectorize();
  const world = await createExactFilterWorld(
    [
      ...nearer,
      ...times(100, (i) => fact(1 + i, `urn:s${i}`, "urn:fits")),
      ...times(101, (i) => fact(1 + i, `urn:s${i}`, "urn:over")),
    ],
    vectorize,
  );
  try {
    assert.deepStrictEqual(
      (await world.search({ include: { predicates: ["urn:fits"] } })).map(
        ([subject]) => subject,
      ),
      ["urn:s0", "urn:s1", "urn:s2"],
    );
    assert.deepStrictEqual(vectorize.calls, { query: 0, getByIds: 5 });

    assert.deepStrictEqual(
      await world.search({ include: { predicates: ["urn:over"] } }),
      [],
    );
    assert.deepStrictEqual(vectorize.calls, { query: 1, getByIds: 5 });
  } finally {
    await world.d1.dispose();
  }
});

/** Three near facts and one far one; the index alone returns all but the far one. */
const small = [
  ...times(3, (i) => fact(i / 10, `urn:near${i}`)),
  fact(5, "urn:far"),
];

test("a search without a filter only asks the index", async () => {
  const vectorize = new LimitedVectorize();
  const world = await createExactFilterWorld(small, vectorize);
  try {
    for (const filter of [{}, { include: { subjects: [] }, exclude: {} }]) {
      assert.deepStrictEqual((await world.search(filter)).length, 3);
    }
    assert.deepStrictEqual(vectorize.calls, { query: 2, getByIds: 0 });
  } finally {
    await world.d1.dispose();
  }
});

const failing = new LimitedVectorize();
failing.getByIds = () => Promise.reject(new Error("Vectorize is down"));
const wrongLength = new LimitedVectorize();
wrongLength.getByIds = async (ids) => ids.map((id) => ({ id, values: [1] }));

const unreadable: Array<[string, VectorizeIndexLike]> = [
  ["has no getByIds", withoutReads()],
  ["fails to read", failing],
  ["returns vectors of another length", wrongLength],
];

/** withoutReads is a binding from before `getByIds` was part of the type. */
function withoutReads(): VectorizeIndexLike {
  const index = new LimitedVectorize();
  return {
    query: index.query,
    upsert: (vectors) => index.upsert(vectors),
    deleteByIds: (ids) => index.deleteByIds(ids),
  };
}

for (const [name, vectorize] of unreadable) {
  test(`filters the index's nearest when the binding ${name}`, async () => {
    const world = await createExactFilterWorld(small, vectorize);
    try {
      assert.deepStrictEqual(
        (
          await world.search({
            include: { subjects: ["urn:near1", "urn:far"] },
          })
        ).map(([subject]) => subject),
        ["urn:near1"],
      );
    } finally {
      await world.d1.dispose();
    }
  });
}
