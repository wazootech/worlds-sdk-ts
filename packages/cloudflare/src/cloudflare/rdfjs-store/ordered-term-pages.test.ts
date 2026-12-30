import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { collectQuads } from "./d1-rdfjs-store-read.ts";
import { D1RdfjsStore } from "./mod.ts";
import { compareText } from "./ordered-term-pages.ts";

const { quad, namedNode, literal } = DataFactory;
const predicate = namedNode("urn:p");

test("term order matches SQLite for prefixes and supplementary characters", () => {
  const values = ["", "a", "aa", "b", "\uE000", "😀"];
  assert.deepEqual([...values].reverse().sort(compareText), values);
  assert.equal(compareText("same", "same"), 0);
});

for (const worldId of [undefined, "w"]) {
  test(`split terms keep every quad across predicate, graph and datatype ties (${worldId ?? "standalone"})`, async () => {
    const d1 = await createTestD1();
    try {
      const { connection } = d1;
      const store = new D1RdfjsStore({ connection, worldId, matchPageSize: 2 });
      await store.ensureSchema();
      connection.worldIndexed = Boolean(worldId);
      const subjects = ["😀", "\uE000", "a", "aa"].map((value) =>
        namedNode("urn:" + value),
      );
      const insertions = subjects.flatMap((subject) => [
        quad(subject, predicate, literal("x")),
        quad(subject, predicate, literal("x", "en")),
        quad(subject, predicate, literal("x", "es")),
        quad(subject, predicate, literal("x"), namedNode("urn:g")),
        quad(subject, namedNode("urn:q"), literal("x")),
      ]);
      await store.applyPatch({ insertions, deletions: [] });
      const found = await collectQuads(
        store.matchAny(subjects, null, null, null)!,
      );
      assert.deepEqual(
        found.map((item) => hashQuad(item)).sort(),
        insertions.map((item) => hashQuad(item)).sort(),
      );
    } finally {
      await d1.dispose();
    }
  });
}

test("an oversized value on either side of the page boundary keeps its key", async () => {
  const d1 = await createTestD1();
  try {
    const store = new D1RdfjsStore({
      connection: d1.connection,
      matchPageSize: 100,
    });
    await store.ensureSchema();
    const subject = namedNode("urn:s");
    const insertions = Array.from({ length: 102 }, (_, i) =>
      quad(
        subject,
        predicate,
        literal(
          String(i).padStart(3, "0") +
            (i === 99 || i === 100 ? "x".repeat(41000) : ""),
        ),
      ),
    );
    await store.applyPatch({ insertions, deletions: [] });
    const found = await collectQuads(
      store.matchAny(
        [subject, namedNode("urn:missing")],
        predicate,
        null,
        null,
      )!,
    );
    assert.deepEqual(
      found.map((item) => hashQuad(item)).sort(),
      insertions.map((item) => hashQuad(item)).sort(),
    );
  } finally {
    await d1.dispose();
  }
});

test("a full page ending between terms resumes at the next term", async () => {
  const d1 = await createTestD1();
  try {
    const store = new D1RdfjsStore({
      connection: d1.connection,
      matchPageSize: 2,
    });
    await store.ensureSchema();
    const first = namedNode("urn:first");
    const second = namedNode("urn:second");
    const insertions = [
      quad(first, predicate, literal("1")),
      quad(first, predicate, literal("2")),
      quad(second, predicate, literal("3")),
    ];
    await store.applyPatch({ insertions, deletions: [] });
    const found = await collectQuads(
      store.matchAny([second, first], predicate, null, null)!,
    );
    assert.deepEqual(found.map((item) => item.object.value).sort(), [
      "1",
      "2",
      "3",
    ]);
  } finally {
    await d1.dispose();
  }
});
