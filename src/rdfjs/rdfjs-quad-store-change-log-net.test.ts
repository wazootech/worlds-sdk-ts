import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { DataFactory } from "n3";
import {
  InMemoryChangeLogStore,
  createRdfjsStoreCommitHandler,
} from "@/client/quad-store/mod.ts";
import type { ImportRequest } from "@/client/quad-store/mod.ts";
import {
  SHAPES_GRAPH,
  ShaclViolationError,
  createRdfjsShaclSource,
  validateWrite,
} from "@/shacl/mod.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";
import type { RdfjsQuadStoreOptions } from "./rdfjs-quad-store.ts";

const { quad, namedNode, literal, blankNode, defaultGraph } = DataFactory;

/** fact builds `<urn:name> <urn:p> "name"`. */
const fact = (name: string, graph: rdfjs.Quad_Graph = defaultGraph()) =>
  quad(namedNode(`urn:${name}`), namedNode("urn:p"), literal(name), graph);

const importOf = (
  quads: rdfjs.Quad[],
  rest: Omit<ImportRequest, "source"> = {},
): ImportRequest => ({ source: { kind: "quads", quads }, ...rest });

/** openWorld opens an in-memory world whose imports and SPARQL updates are logged. */
function openWorld(options: RdfjsQuadStoreOptions = {}) {
  const store = new MemoryStore();
  const quadStore = new RdfjsQuadStore({
    store,
    changeLogEnabled: true,
    ...options,
  });
  const engine = new WazooSparqlEngine({
    store,
    createTransaction: () => quadStore.createTransaction(),
  });
  /** changes lists what the log gained since the last call, as `+name` and `-name`. */
  let seen = 0;
  const changes = async () => {
    const entries = (await quadStore.changeLogStore.list()).slice(seen);
    seen += entries.length;
    return entries.map(
      ({ operation, quad: changed }) =>
        (operation === "add" ? "+" : "-") + changed.object.value,
    );
  };
  const update = (query: string) => engine.execute({ query });
  return { store, quadStore, changes, update };
}

test("the change log leaves out a fact that was already stored", async () => {
  const { quadStore, changes } = openWorld();
  await quadStore.import(importOf([fact("a")]));
  expect(await changes()).toEqual(["+a"]);

  await quadStore.import(importOf([fact("a"), fact("b")]));
  expect(await changes()).toEqual(["+b"]);
});

test("the change log counts a fact once when an import repeats it", async () => {
  const { quadStore, changes } = openWorld();
  await quadStore.import(importOf([fact("a"), fact("a")]));
  expect(await changes()).toEqual(["+a"]);
});

test("a replace import logs only the difference", async () => {
  const { quadStore, changes } = openWorld();
  await quadStore.import(importOf([fact("a"), fact("b")]));
  await changes();

  await quadStore.import(importOf([fact("b"), fact("c")], { mode: "replace" }));
  expect(await changes()).toEqual(["-a", "+c"]);
});

test("the last operation on a fact in one update decides what is logged", async () => {
  const { changes, update } = openWorld();
  const a = `<urn:a> <urn:p> "a"`;

  await update(`INSERT DATA { ${a} } ; DELETE DATA { ${a} }`);
  expect(await changes()).toEqual([]);
  await update(`DELETE DATA { ${a} } ; INSERT DATA { ${a} }`);
  expect(await changes()).toEqual(["+a"]);
  await update(`DELETE DATA { ${a} } ; INSERT DATA { ${a} }`);
  expect(await changes()).toEqual([]);
  await update(`INSERT DATA { ${a} } ; DELETE DATA { ${a} }`);
  expect(await changes()).toEqual(["-a"]);
  await update(`DELETE DATA { ${a} }`);
  expect(await changes()).toEqual([]);
});

test("dropping a graph logs each of its facts and none of another graph's", async () => {
  const { quadStore, changes, update } = openWorld();
  const graph = namedNode("urn:g");
  await quadStore.import(
    importOf([fact("a", graph), fact("b", graph), fact("a")]),
  );
  await changes();

  await update("DROP GRAPH <urn:g>");
  expect(await changes()).toEqual(["-a", "-b"]);
  const left = await quadStore.changeLogStore.asOf("2999-01-01T00:00:00Z");
  expect(left).toHaveLength(1);
  expect(left[0]!.equals(fact("a"))).toBe(true);
});

test("a write that SHACL refuses changes neither the store nor the log", async () => {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  const { quadStore, changes } = openWorld({
    store,
    commit: async (patch, context) => {
      const source = createRdfjsShaclSource(store);
      await validateWrite({ patch, context, source });
      await write(patch, context);
    },
  });
  const shape = `PREFIX sh: <http://www.w3.org/ns/shacl#>
    <${SHAPES_GRAPH}> {
      <urn:shape> sh:targetSubjectsOf <urn:p> ; sh:property <urn:shape-p> .
      <urn:shape-p> sh:path <urn:p> ; sh:maxCount 1 .
    }`;
  await quadStore.import({
    source: {
      kind: "serialized",
      data: shape,
      contentType: "application/trig",
    },
  });
  await quadStore.import(importOf([fact("a")]));
  await changes();

  const second = quad(namedNode("urn:a"), namedNode("urn:p"), literal("no"));
  await expect(quadStore.import(importOf([second]))).rejects.toThrow(
    ShaclViolationError,
  );
  expect(await changes()).toEqual([]);
  expect(store.countQuads(second.subject, null, null, null)).toBe(1);
});

test("a fact that has no ID is refused before anything is written", async () => {
  const { store, quadStore, changes } = openWorld();
  const aboutFact = quad(
    namedNode("urn:reifier"),
    namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#reifies"),
    fact("a") as unknown as rdfjs.Quad_Object,
  );

  await expect(
    quadStore.import(importOf([fact("b"), aboutFact], { mode: "replace" })),
  ).rejects.toThrow("failed to compute content hashes");
  expect(await changes()).toEqual([]);
  expect(store.size).toBe(0);
});

test("the log follows commit order when imports run at the same time", async () => {
  const { store, quadStore } = openWorld();
  const others = Array.from({ length: 50 }, (_, i) => fact(`other-${i}`));
  await Promise.all([
    quadStore.import(importOf([...others, fact("last")])),
    quadStore.import(importOf(others, { mode: "replace" })),
  ]);

  const replayed = await quadStore.changeLogStore.asOfSequence(Infinity);
  const names = (quads: rdfjs.Quad[]) =>
    quads.map(({ object }) => object.value).sort();
  expect(names(replayed)).toEqual(names(store.getQuads()));
  expect(store.size).toBe(others.length);
});

test("a commit that fails does not stop the next one", async () => {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  let refuse = true;
  const { quadStore, changes } = openWorld({
    store,
    commit: async (patch, context) => {
      if (refuse) throw new Error("refused");
      await write(patch, context);
    },
  });
  await expect(quadStore.import(importOf([fact("a")]))).rejects.toThrow(
    "refused",
  );
  refuse = false;
  await quadStore.import(importOf([fact("b")]));
  expect(await changes()).toEqual(["+b"]);
});

test("a SPARQL update is logged with the transaction's writer", async () => {
  const { store, quadStore } = openWorld();
  const provenance = { writer: "agent-7", source: "chat" };
  const engine = new WazooSparqlEngine({
    store,
    createTransaction: () => quadStore.createTransaction({ provenance }),
  });
  await engine.execute({ query: `INSERT DATA { <urn:a> <urn:p> "a" }` });

  const [entry] = await quadStore.changeLogStore.list();
  expect(entry).toMatchObject({ actor: "agent-7", source: "chat" });
});

test("a blank node keeps its label in the log", async () => {
  const { quadStore, changes } = openWorld();
  const node = blankNode("person");
  const named = quad(node, namedNode("urn:name"), literal("Ada"));
  await quadStore.import(importOf([named]));
  await quadStore.import(
    importOf([quad(blankNode("person"), named.predicate, literal("Ada"))]),
  );
  expect(await changes()).toEqual(["+Ada"]);
  const [replayed] = await quadStore.changeLogStore.asOfSequence(1);
  expect(replayed!.subject.equals(node)).toBe(true);
});

const entryAt = (recordedAt: string, name: string) => ({
  transactionId: `tx-${name}`,
  recordedAt,
  operation: "add" as const,
  quadId: name,
  quad: fact(name),
});

test("InMemoryChangeLogStore.list applies every part of the query", async () => {
  const log = new InMemoryChangeLogStore();
  const { quadId } = await log.record(entryAt("2026-12-04T00:00:00Z", "a"));
  await log.record({
    ...entryAt("2026-12-04T00:00:01Z", "a"),
    transactionId: "tx-later",
    operation: "remove",
  });

  const found = await log.list({ quadId, transactionId: "tx-later" });
  expect(found.map(({ sequence }) => sequence)).toEqual([2]);
});

test("InMemoryChangeLogStore.asOf compares times, not their spelling", async () => {
  const log = new InMemoryChangeLogStore();
  await log.record(entryAt("2026-12-04T00:00:00.000Z", "a"));
  await log.record(entryAt("2026-12-04T00:00:00.500Z", "b"));

  const namesAt = async (time: string) =>
    (await log.asOf(time)).map(({ object }) => object.value);
  expect(await namesAt("2026-12-04T00:00:00Z")).toEqual(["a"]);
  expect(await namesAt("2026-12-03T16:00:00.600-08:00")).toEqual(["a", "b"]);
  await expect(log.asOf("yesterday")).rejects.toThrow(RangeError);
});

test("a caller cannot rewrite an entry of InMemoryChangeLogStore", async () => {
  const log = new InMemoryChangeLogStore();
  await log.record(entryAt("2026-12-04T00:00:00Z", "a"));
  const [entry] = await log.list();
  expect(() => {
    entry!.operation = "remove";
  }).toThrow(TypeError);
  expect((await log.list())[0]!.operation).toBe("add");
});
