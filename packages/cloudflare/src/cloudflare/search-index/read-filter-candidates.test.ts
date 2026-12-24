import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { cosineSimilarity } from "@wazootech/worlds-sdk/search-index";
import {
  buildFilterCandidatesStatement,
  type FilterScan,
  filterScans,
} from "./filter-candidates-sql.ts";
import {
  MAX_SCANNED_QUADS,
  readFilterCandidates,
} from "./read-filter-candidates.ts";

const { blankNode, literal, namedNode, quad } = DataFactory;
const A = "w_00000000000000000000000001";
const B = "w_00000000000000000000000002";
const p = namedNode("urn:p");

async function createWorlds(worldIds: Array<string | undefined>) {
  const d1 = await createTestD1();
  const sdks = [];
  for (const worldId of worldIds) {
    sdks.push(
      await createCloudflareWorldsSdk({ database: d1.database, worldId }),
    );
  }
  const read = async (worldId: string | undefined, filter: QuadFilter) =>
    (
      await readFilterCandidates({ connection: d1.connection, worldId }, filter)
    )?.map(({ subject, value }) => `${subject} ${value}`);
  return { d1, sdks, read };
}

type Worlds = Awaited<ReturnType<typeof createWorlds>>;

const add = (sdk: Worlds["sdks"][number], quads: ReturnType<typeof quad>[]) =>
  sdk.import({ source: { kind: "quads", quads } });

/** crowd adds more quads with one predicate to a world than a read checks. */
const crowd = ({ d1 }: Worlds, worldId: string, predicate = "urn:p") =>
  d1.connection.execute({
    sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type, world_id)
      SELECT 'crowd' || i, 'urn:crowd' || i, 'NamedNode', ?, 'x', 'Literal', '', 'DefaultGraph', ? FROM n`,
    args: [2 * MAX_SCANNED_QUADS, predicate, worldId],
  });

for (const worldIds of [[undefined], [A, B]]) {
  test(`reads each stored text once (${worldIds[0] ? "shared" : "own"} database)`, async () => {
    const worlds = await createWorlds(worldIds);
    try {
      const [sdk, other] = worlds.sdks;
      const subject = namedNode("urn:s");
      const facts = [
        quad(subject, p, literal("color", "en")),
        quad(subject, p, literal("color", "es")),
        quad(subject, p, namedNode("urn:not-a-text")),
        quad(blankNode("b"), p, literal("blank")),
      ];
      const gone = quad(subject, p, literal("gone"));
      await add(sdk!, [...facts, gone]);
      if (other) {
        await add(other, [...facts, quad(subject, p, literal("not yours"))]);
      }
      // Deleting a fact leaves its chunk rows until a reindex.
      await sdk!.sparql({ query: 'DELETE DATA { <urn:s> <urn:p> "gone" }' });
      assert.deepStrictEqual(
        await worlds.read(worldIds[0], { include: { subjects: ["urn:s"] } }),
        ["urn:s color"],
      );
      assert.deepStrictEqual(
        await worlds.read(worldIds[0], { exclude: { subjects: ["urn:s"] } }),
        ["b blank"],
      );
      assert.deepStrictEqual(
        await worlds.read(worldIds[0], { include: { subjects: ["urn:none"] } }),
        [],
      );
      assert.deepStrictEqual(await worlds.read(worldIds[0], {}), undefined);
    } finally {
      await worlds.d1.dispose();
    }
  });
}

test("another world's facts don't hide the facts of a small world", async () => {
  const worlds = await createWorlds([A, B]);
  try {
    await add(worlds.sdks[0]!, [quad(namedNode("urn:s"), p, literal("mine"))]);
    await crowd(worlds, B);
    const filter = { include: { predicates: ["urn:p"] } };
    assert.deepStrictEqual(await worlds.read(A, filter), ["urn:s mine"]);
  } finally {
    await worlds.d1.dispose();
  }
});

test("a fact is found in a large world by its subject, predicate or graph", async () => {
  const worlds = await createWorlds([A]);
  try {
    const [s, q, g] = ["urn:s", "urn:q", "urn:g"].map((iri) => namedNode(iri));
    await add(worlds.sdks[0]!, [quad(s!, q!, literal("mine"), g!)]);
    await crowd(worlds, A);
    for (const include of [
      { subjects: ["urn:s"] },
      { predicates: ["urn:q"] },
      { graphs: ["urn:g"] },
      // One criterion that finds too many quads, then one that doesn't.
      { predicates: ["urn:p", "urn:q"], graphs: ["urn:g"] },
    ]) {
      assert.deepStrictEqual(await worlds.read(A, { include }), ["urn:s mine"]);
    }
    const exclude = { predicates: ["urn:p"] };
    assert.deepStrictEqual(await worlds.read(A, { exclude }), undefined);
  } finally {
    await worlds.d1.dispose();
  }
});

test("a read checks a limited number of quads", async () => {
  const worlds = await createWorlds([A, B]);
  try {
    await crowd(worlds, B);
    const scans: Array<[FilterScan, string, QuadFilter["include"]]> = [
      ["predicates", A, { predicates: ["urn:p"] }],
      ["graphs", A, { graphs: [""] }],
      ["world", B, { subjects: ["urn:none"] }],
    ];
    for (const [scan, worldId, include] of scans) {
      const { sql, args } = buildFilterCandidatesStatement({
        filter: { include },
        scan,
        worldId,
        maxScanned: 1000,
        maxCandidates: 100,
      });
      const { meta } = (await worlds.d1.database
        .prepare(sql)
        .bind(...args!)
        .all()) as unknown as { meta: { rows_read: number } };
      // About three per quad: through an index, to count it, and to match it.
      assert.ok(meta.rows_read < 5000, `${scan} read ${meta.rows_read} rows`);
    }
  } finally {
    await worlds.d1.dispose();
  }
});

test("a filter can be as long as D1's limit of 100 parameters allows", async () => {
  const worlds = await createWorlds([A]);
  try {
    await add(worlds.sdks[0]!, [quad(namedNode("urn:s0"), p, literal("mine"))]);
    const subjects = Array.from({ length: 98 }, (_, i) => `urn:s${i}`);
    assert.deepStrictEqual(await worlds.read(A, { include: { subjects } }), [
      "urn:s0 mine",
    ]);
  } finally {
    await worlds.d1.dispose();
  }
});

test("only included criteria are used to find facts", () => {
  assert.deepStrictEqual(
    filterScans({ include: { subjects: [], graphs: ["urn:g"] } }),
    ["graphs", "world"],
  );
  assert.deepStrictEqual(filterScans({ exclude: { subjects: ["urn:s"] } }), [
    "world",
  ]);
});

test("a vector of zeros is not similar to anything", () => {
  assert.deepStrictEqual(cosineSimilarity([0, 0], [1, 2]), 0);
});

test("a world is scanned by quad id, whichever indexes it has", async () => {
  const { d1 } = await createWorlds([A]);
  try {
    const { sql, args } = buildFilterCandidatesStatement({
      filter: { exclude: { graphs: ["urn:g"] } },
      scan: "world",
      worldId: A,
      maxScanned: 10,
      maxCandidates: 10,
    });
    const { rows } = await d1.connection.execute<{ detail: string }>({
      sql: `EXPLAIN QUERY PLAN ${sql}`,
      args,
    });
    const plan = rows.map(({ detail }) => detail);
    assert.ok(
      plan.includes(
        "SEARCH quads USING INDEX sqlite_autoindex_quads_1 (world_id=?)",
      ),
      plan.join(),
    );
  } finally {
    await d1.dispose();
  }
});
