import assert from "node:assert/strict";
import test from "node:test";
import { rejected, thrown } from "../../../test/thrown.ts";
import type { InferenceOptions } from "@/cloudflare/d1-client-base-options.ts";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { backfillInference } from "./backfill-inference.ts";
import {
  DEFAULT_INFERENCE_LIMITS,
  InferenceSizeGuardError,
} from "./inference-limits.ts";
import { loadAssertedQuads, measureQuads } from "./load-asserted-quads.ts";
import { PREFIX } from "./inference-commit-test-helpers.ts";

const OWL = "PREFIX owl: <http://www.w3.org/2002/07/owl#>\n";
const TRANSITIVE = "ex:next a owl:TransitiveProperty .";

/** links is a chain from `from` to `to`, whose n links entail about n² / 2 facts. */
const links = (from: number, to: number) =>
  Array.from(
    { length: to - from },
    (_, i) => `ex:c${from + i} ex:next ex:c${from + i + 1} .`,
  ).join(" ");

/** openWorld stores `data` with inference off, and then turns it on. */
async function openWorld(data: string, inference: Partial<InferenceOptions>) {
  const substrate = await createTestD1();
  const open = (options?: InferenceOptions) =>
    createCloudflareWorldsSdk({
      database: substrate.database,
      worldId: "w",
      ...(options && { inference: options }),
    });
  const prefixes = PREFIX + OWL;
  if (data) {
    const plain = await open();
    await plain.sparql({ query: `${prefixes}INSERT DATA { ${data} }` });
  }
  const sdk = await open({ enabled: true, ...inference });
  const snapshot = async () => {
    const tables = ["quads", "chunks"];
    const read = tables.map((table) =>
      substrate.connection.execute({
        sql: `SELECT * FROM ${table} ORDER BY rowid`,
      }),
    );
    return JSON.stringify((await Promise.all(read)).map(({ rows }) => rows));
  };
  return {
    substrate,
    snapshot,
    update: (query: string) => sdk.sparql({ query: prefixes + query }),
    importTurtle: (turtle: string, mode: "merge" | "replace") =>
      sdk.import({
        mode,
        source: {
          kind: "serialized",
          contentType: "text/turtle",
          data: prefixes + turtle,
        },
      }),
    backfill: () =>
      backfillInference({
        database: substrate.database,
        worldId: "w",
        inference,
      }),
  };
}

type World = Awaited<ReturnType<typeof openWorld>>;

const WRITES: Record<string, (world: World) => Promise<unknown>> = {
  "a SPARQL update": (world) => world.update(`INSERT DATA { ${links(5, 40)} }`),
  "an update whose first part would fit": (world) =>
    world.update(
      `INSERT DATA { ex:a ex:b ex:c } ; INSERT DATA { ${links(5, 40)} }`,
    ),
  "a merge import": (world) => world.importTurtle(links(5, 40), "merge"),
  "a replace import": (world) =>
    world.importTurtle(TRANSITIVE + links(0, 40), "replace"),
};

const LIMITS: Array<[keyof typeof DEFAULT_INFERENCE_LIMITS, number]> = [
  ["maxAssertedQuads", 30],
  ["maxAssertedBytes", 2500],
  ["maxDerivedQuads", 400],
  ["maxDerivedSize", 30_000],
  ["maxWork", 24_000],
];

for (const [limit, maximum] of LIMITS) {
  for (const [name, write] of Object.entries(WRITES)) {
    test(`${limit}: ${name} is refused and writes nothing`, async () => {
      const world = await openWorld(TRANSITIVE + links(0, 5), {
        [limit]: maximum,
      });
      try {
        const before = await world.snapshot();
        const error = await rejected(
          () => write(world),
          InferenceSizeGuardError,
          "Nothing was written",
        );
        assert.deepStrictEqual([error.limit, error.maximum], [limit, maximum]);
        assert.deepStrictEqual(await world.snapshot(), before);
        // The world still takes a write that fits.
        await world.update("INSERT DATA { ex:c5 ex:next ex:c6 }");
        assert.notDeepStrictEqual(await world.snapshot(), before);
      } finally {
        await world.substrate.dispose();
      }
    });
  }

  test(`${limit}: a backfill is refused and writes nothing`, async () => {
    const world = await openWorld(TRANSITIVE + links(0, 40), {
      [limit]: maximum,
    });
    try {
      const before = await world.snapshot();
      const error = await rejected(world.backfill, InferenceSizeGuardError);
      assert.deepStrictEqual(error.limit, limit);
      assert.deepStrictEqual(await world.snapshot(), before);
    } finally {
      await world.substrate.dispose();
    }
  });
}

test("a world that was accepted can be cut down again", async () => {
  // What the import takes is close to the limits, and the deletion reasons twice.
  const world = await openWorld("", {
    maxDerivedQuads: 600,
    maxWork: 40_000,
  });
  try {
    await world.importTurtle(TRANSITIVE + links(0, 25), "merge");
    await rejected(
      () => world.importTurtle(links(25, 40), "merge"),
      InferenceSizeGuardError,
    );
    await world.update(`DELETE DATA { ${TRANSITIVE} }`);
    const { rows } = await world.substrate.connection.execute<{ n: number }>({
      sql: "SELECT COUNT(*) AS n FROM quads WHERE derived = 1",
    });
    assert.deepStrictEqual(Number(rows[0]!.n), 0);
  } finally {
    await world.substrate.dispose();
  }
});

test("the stored text is measured as it is read back", async () => {
  const world = await openWorld(
    `ex:a ex:p "plain", "été"@fr, "日本語", "🙂", 42 . GRAPH ex:g { ex:a ex:p _:b }`,
    {},
  );
  try {
    const limits = { ...DEFAULT_INFERENCE_LIMITS };
    const load = () =>
      loadAssertedQuads(world.substrate.connection, { worldId: "w", limits });
    const { quads, bytes } = measureQuads(await load());
    assert.deepStrictEqual(quads, 6);
    limits.maxAssertedBytes = bytes;
    await load();
    limits.maxAssertedBytes = bytes - 1;
    const error = await rejected(load, InferenceSizeGuardError);
    assert.deepStrictEqual(error.limit, "maxAssertedBytes");
  } finally {
    await world.substrate.dispose();
  }
});

test("the error keeps its two counts", () => {
  const error = thrown(() => {
    throw new InferenceSizeGuardError(3, 2);
  }, InferenceSizeGuardError);
  assert.deepStrictEqual(
    [error.name, error.assertedQuads, error.maxAssertedQuads, error.limit],
    ["InferenceSizeGuardError", 3, 2, "maxAssertedQuads"],
  );
});

test("quads that are stored already count once", async () => {
  const data = links(0, 30);
  const world = await openWorld(data, { maxAssertedQuads: 40 });
  try {
    await world.importTurtle(data, "merge");
    await assert.rejects(
      () => world.importTurtle(links(30, 41), "merge"),
      InferenceSizeGuardError,
    );
  } finally {
    await world.substrate.dispose();
  }
});
