import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1, type TestD1 } from "@/cloudflare/d1-test-substrate.ts";

const { literal, namedNode, quad } = DataFactory;
const note = (subject: string, text: string) =>
  quad(namedNode(subject), namedNode("urn:note"), literal(text));

async function openWorld({ database }: TestD1, worldId?: string) {
  const sdk = await createCloudflareWorldsSdk({
    database,
    worldId,
    candidateCount: 2,
  });
  const found = async (query: string) =>
    (await sdk.search({ query })).results?.map(({ subject }) => subject).sort();
  const add = (...quads: ReturnType<typeof note>[]) =>
    sdk.import({ source: { kind: "quads", quads } });
  return { sdk, found, add };
}

async function withD1(run: (d1: TestD1) => Promise<void>): Promise<void> {
  const d1 = await createTestD1();
  try {
    await run(d1);
  } finally {
    await d1.dispose();
  }
}

for (const worldId of [undefined, "w1"]) {
  test(`search: deleted text is not found (${worldId ?? "unscoped"})`, () =>
    withD1(async (d1) => {
      const { sdk, found, add } = await openWorld(d1, worldId);
      await add(note("urn:a", "walrus one"), note("urn:b", "walrus"));
      assert.deepStrictEqual(await found("walrus"), ["urn:a", "urn:b"]);

      await sdk.sparql({
        query: 'DELETE DATA { <urn:b> <urn:note> "walrus" }',
      });
      assert.deepStrictEqual(await found("walrus"), ["urn:a"]);

      // Text that is written again is found again, once.
      await add(note("urn:b", "walrus"));
      assert.deepStrictEqual(await found("walrus"), ["urn:a", "urn:b"]);
    }));

  test(`search: deleted text takes no place in the results (${worldId ?? "unscoped"})`, () =>
    withD1(async (d1) => {
      const { sdk, found, add } = await openWorld(d1, worldId);
      const gone = ["urn:1", "urn:2", "urn:3"];
      await add(
        ...gone.map((subject) => note(subject, "walrus")),
        note("urn:kept", "a much longer note that mentions a walrus once"),
      );
      for (const subject of gone) {
        await sdk.sparql({ query: `DELETE WHERE { <${subject}> ?p ?o }` });
      }
      assert.deepStrictEqual(await found("walrus"), ["urn:kept"]);
    }));
}

test("search: a fact deleted in one world is still found in another", () =>
  withD1(async (d1) => {
    const one = await openWorld(d1, "w1");
    const two = await openWorld(d1, "w2");
    for (const world of [one, two]) await world.add(note("urn:a", "walrus"));
    await one.sdk.sparql({ query: "DELETE WHERE { <urn:a> ?p ?o }" });
    assert.deepStrictEqual(await one.found("walrus"), []);
    assert.deepStrictEqual(await two.found("walrus"), ["urn:a"]);
  }));
