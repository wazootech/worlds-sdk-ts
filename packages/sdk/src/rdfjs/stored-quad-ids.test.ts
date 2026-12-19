import type * as rdfjs from "@rdfjs/types";
import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { MemoryStore } from "@wazootech/sparql-engine";
import { hashQuad } from "@/client/quad-store/mod.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";
import { rememberQuadIds, storedIds } from "./stored-quad-ids.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (object: string) =>
  quad(namedNode("urn:s"), namedNode("urn:p"), literal(object));

/** unaddressable has a triple term as its subject, so it has no quad ID. */
const unaddressable = quad(
  fact("inner") as unknown as rdfjs.Quad_Subject,
  namedNode("urn:p"),
  literal("outer"),
) as rdfjs.Quad;

/** BatchStore is a MemoryStore with hasMany; it logs what each read asks. */
class BatchStore extends MemoryStore {
  public readonly passes: string[][] = [];
  public matches = 0;

  public override match(
    ...pattern: Parameters<MemoryStore["match"]>
  ): ReturnType<MemoryStore["match"]> {
    this.matches++;
    return super.match(...pattern);
  }

  public hasMany(quads: readonly rdfjs.Quad[]): Promise<boolean[]> {
    this.passes.push(quads.map((q) => q.object.value));
    return Promise.resolve(
      quads.map(
        (q) => this.countQuads(q.subject, q.predicate, q.object, q.graph) === 1,
      ),
    );
  }
}

test("storedIds - asks hasMany once, for each quad that has an ID", async () => {
  const store = new BatchStore();
  store.addQuad(fact("two"));
  const asked = [fact("one"), fact("two"), fact("one"), unaddressable];
  const ids = await storedIds(store, asked, rememberQuadIds());
  expect([...ids]).toStrictEqual([hashQuad(fact("two"))]);
  expect(store.passes).toStrictEqual([["one", "two"]]);
  expect(store.matches).toBe(0);
});

test("storedIds - without hasMany, matches each quad and finds the same", async () => {
  const store = new MemoryStore();
  store.addQuad(fact("two"));
  const asked = [fact("one"), fact("two"), fact("one"), unaddressable];
  const ids = await storedIds(store, asked, rememberQuadIds());
  expect([...ids]).toStrictEqual([hashQuad(fact("two"))]);
});

test("RdfjsQuadStore - a merge import looks its quads up in one pass, a replace import in none", async () => {
  const store = new BatchStore();
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: { enabled: true },
  });
  const write = (mode: "merge" | "replace", ...objects: string[]) =>
    quadStore.import({
      mode,
      source: { kind: "quads", quads: objects.map(fact) },
    });
  await write("merge", "one", "two");
  await write("merge", "two", "three");
  expect(store.passes).toStrictEqual([
    ["one", "two"],
    ["two", "three"],
  ]);
  expect(store.matches).toBe(0);
  await write("replace", "three", "four");
  expect(store.passes.length).toBe(2);

  const name = new Map(
    ["one", "two", "three", "four"].map((o) => [hashQuad(fact(o)), o]),
  );
  const records = await quadStore.provenanceStore.list();
  expect(
    records.map((r) => `${r.type} ${name.get(r.quadId)}`).sort(),
  ).toStrictEqual([
    "remove one",
    "remove two",
    "write four",
    "write one",
    "write three",
    "write two",
  ]);
});

test("rememberQuadIds - hashes a quad once, with an ID or without one", () => {
  for (const source of [fact("one"), unaddressable]) {
    let reads = 0;
    const counted = new Proxy(source, {
      get(target, key) {
        if (key === "subject") reads++;
        return Reflect.get(target, key) as unknown;
      },
    });
    const quadIdOf = rememberQuadIds();
    const first = quadIdOf(counted);
    const hashing = reads;
    expect(hashing).toBeGreaterThan(0);
    expect(quadIdOf(counted)).toBe(first);
    expect(reads).toBe(hashing);
  }
});
