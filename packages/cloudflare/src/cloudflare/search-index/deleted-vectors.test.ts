import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createExactFilterWorld, fact } from "./exact-filter-test-helpers.ts";
import { keepStoredHits } from "./keep-stored-hits.ts";
import { LimitedVectorize } from "./limited-vectorize.ts";

const { literal, namedNode, quad } = DataFactory;
const note = (subject: string, text: string, language?: string) =>
  quad(namedNode(subject), namedNode("urn:note"), literal(text, language));

/** These tests never delete vectors, like a Vectorize delete that failed. */
async function openWorld(
  { database }: TestD1,
  vectorize: LimitedVectorize,
  worldId = "w1",
) {
  const sdk = await createCloudflareWorldsSdk({
    database,
    worldId,
    vectorize,
    vectorDimensions: 2,
    embeddingService: {
      embed: async (texts: string[]) => texts.map(() => [1, 0]),
    },
  });
  return {
    add: (...quads: ReturnType<typeof note>[]) =>
      sdk.import({ source: { kind: "quads", quads } }),
    remove: (query: string) => sdk.sparql({ query }),
    /** No word of the query is in a fact, so only vectors can match. */
    search: () => sdk.search({ query: "breakfast" }),
  };
}

async function withD1(run: (d1: TestD1) => Promise<void>): Promise<void> {
  const d1 = await createTestD1();
  try {
    await run(d1);
  } finally {
    await d1.dispose();
  }
}

test("vector search: a deleted fact is not found while its vector is left", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, new LimitedVectorize());
    await world.add(note("urn:a", "walrus"), note("urn:b", "walrus"));
    assert.strictEqual((await world.search()).results?.length, 2);

    await world.remove("DELETE WHERE { <urn:b> ?p ?o }");
    const one = await world.search();
    assert.strictEqual(one.mode, "semantic");
    assert.deepStrictEqual(
      one.results?.map(({ subject }) => subject),
      ["urn:a"],
    );

    await world.remove("DELETE WHERE { ?s ?p ?o }");
    assert.deepStrictEqual((await world.search()).results, []);
  }));

test("vector search: the pieces of a long text go when it is deleted", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, new LimitedVectorize());
    const long = (word: string) => `${word} `.repeat(500).trim();
    await world.add(note("urn:a", long("walrus")), note("urn:a", long("seal")));
    const pieces = async () =>
      (await world.search()).results!.map(({ text }) => text.slice(0, 4));
    const before = await pieces();
    assert.ok(before.filter((text) => text === "seal").length > 1);
    assert.ok(before.includes("walr"));

    await world.remove(`DELETE DATA { <urn:a> <urn:note> "${long("seal")}" }`);
    assert.deepStrictEqual(
      await pieces(),
      before.filter((text) => text === "walr"),
    );
  }));

test("vector search: text stays while another fact still has it", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, new LimitedVectorize());
    // The two facts share one vector, which names no language.
    await world.add(note("urn:a", "chat", "en"), note("urn:a", "chat", "fr"));
    await world.remove('DELETE DATA { <urn:a> <urn:note> "chat"@fr }');
    assert.strictEqual((await world.search()).results?.length, 1);
    await world.remove('DELETE DATA { <urn:a> <urn:note> "chat"@en }');
    assert.deepStrictEqual((await world.search()).results, []);
  }));

test("vector search: a number does not keep a deleted text", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, new LimitedVectorize());
    const number = quad(
      namedNode("urn:a"),
      namedNode("urn:note"),
      literal("42", namedNode("http://www.w3.org/2001/XMLSchema#integer")),
    );
    await world.add(note("urn:a", "42"), number);
    assert.strictEqual((await world.search()).results?.length, 1);
    await world.remove('DELETE DATA { <urn:a> <urn:note> "42" }');
    assert.deepStrictEqual((await world.search()).results, []);
  }));

test("vector search: another world's fact does not keep a deleted one", () =>
  withD1(async (d1) => {
    const vectorize = new LimitedVectorize();
    const one = await openWorld(d1, vectorize, "w1");
    const two = await openWorld(d1, vectorize, "w2");
    for (const world of [one, two]) await world.add(note("urn:a", "walrus"));
    await one.remove("DELETE WHERE { <urn:a> ?p ?o }");
    assert.deepStrictEqual((await one.search()).results, []);
    assert.strictEqual((await two.search()).results?.length, 1);
  }));

test("vector search: a filtered search does not return deleted facts", async () => {
  const { d1, sdk, search } = await createExactFilterWorld([
    fact(1, "urn:a"),
    fact(2, "urn:b"),
    fact(3, "urn:c", "urn:p", "urn:g"),
  ]);
  try {
    await sdk.sparql({ query: "DELETE WHERE { <urn:a> ?p ?o }" });
    const found = async (filter: Parameters<typeof search>[0]) =>
      (await search(filter)).map(([subject]) => subject);
    assert.deepStrictEqual(await found({}), ["urn:b", "urn:c"]);
    assert.deepStrictEqual(
      await found({ include: { predicates: ["urn:p"] } }),
      ["urn:b", "urn:c"],
    );
  } finally {
    await d1.dispose();
  }
});

test("keepStoredHits: whole texts cost a few rows each among many facts", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, new LimitedVectorize());
    const texts = Array.from({ length: 600 }, (_, n) => `note ${n}`);
    await world.add(...texts.map((text) => note("urn:a", text)));
    const hits = texts.slice(0, 50).map((value, n) => ({
      id: String(n),
      score: 1,
      metadata: {
        subject: "urn:a",
        predicate: "urn:note",
        graph: "",
        value,
      },
    }));
    let rowsRead = 0;
    const connection = Object.assign(Object.create(d1.connection), {
      execute: async ({ sql, args }: { sql: string; args: unknown[] }) => {
        const result = await readRows(d1.database, sql, args);
        rowsRead += result.meta.rows_read;
        return { rows: result.results };
      },
    });
    const kept = await keepStoredHits({ connection, worldId: "w1" }, hits);
    assert.deepStrictEqual(kept, hits);
    assert.ok(rowsRead <= 50 * 4, `${rowsRead} rows read`);
  }));

async function readRows(
  database: D1DatabaseLike,
  sql: string,
  args: unknown[],
) {
  return (await database
    .prepare(sql)
    .bind(...args)
    .all()) as unknown as { results: object[]; meta: { rows_read: number } };
}
