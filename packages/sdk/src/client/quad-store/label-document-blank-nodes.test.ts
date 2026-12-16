import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { createMemoryWorldsSdk } from "@/memory/mod.ts";
import { materializeImportQuads } from "./rdf-formats.ts";

const parse = (data: string, contentType = "text/turtle") =>
  materializeImportQuads({ kind: "serialized", contentType, data });

async function worldWith(documents: string[]) {
  const sdk = createMemoryWorldsSdk();
  for (const data of documents) {
    await sdk.import({
      source: { kind: "serialized", contentType: "text/turtle", data },
    });
  }
  const exported = await sdk.export({ format: { kind: "quads" } });
  if (exported.kind !== "quads") throw new Error("expected quads");
  return { sdk, quads: Array.from(exported.quads) };
}

const ANN = '<urn:ann> <urn:home> [ <urn:city> "Turin" ] .';
const BOB = '<urn:bob> <urn:home> [ <urn:city> "Rome" ] .';

test("unnamed nodes of separate imports stay separate", async () => {
  const { sdk } = await worldWith([ANN, BOB]);
  const result = await sdk.sparql({
    query:
      "SELECT ?who ?city { ?who <urn:home>/<urn:city> ?city } ORDER BY ?who",
  });
  if (result.kind !== "select") throw new Error("expected select");
  const pairs = result.data.results.bindings.map((row) => [
    row.who?.value,
    row.city?.value,
  ]);
  expect(pairs).toEqual([
    ["urn:ann", "Turin"],
    ["urn:bob", "Rome"],
  ]);
});

test("a label written in two documents means two nodes", async () => {
  const { quads } = await worldWith([
    '_:h <urn:city> "Turin" .',
    "<urn:ann> <urn:home> _:h .",
  ]);
  const city = quads.find((quad) => quad.predicate.value === "urn:city");
  const home = quads.find((quad) => quad.predicate.value === "urn:home");
  expect(city?.subject.termType).toBe("BlankNode");
  expect(home?.object.termType).toBe("BlankNode");
  expect(home?.object.value).not.toBe(city?.subject.value);
});

test("importing the same document again adds nothing", async () => {
  const once = await worldWith([ANN]);
  const twice = await worldWith([ANN, ANN]);
  expect(once.quads).toHaveLength(2);
  expect(twice.quads).toHaveLength(2);
});

test("nodes that point at each other or at themselves keep their shape", async () => {
  const [ab, ba, self] = await parse(
    "_:a <urn:knows> _:b . _:b <urn:knows> _:a . _:c <urn:knows> _:c .",
  );
  expect(ab.subject.value).toBe(ba.object.value);
  expect(ab.object.value).toBe(ba.subject.value);
  expect(ab.subject.value).not.toBe(ab.object.value);
  expect(self.subject.value).toBe(self.object.value);
  expect(self.subject.value).not.toBe(ab.subject.value);
});

test("graph names and triple terms are relabelled with the rest", async () => {
  const [named, inGraph] = await parse(
    '<urn:a> <urn:p> _:g . _:g { _:g <urn:q> "x" }',
  );
  expect(inGraph.graph.value).toBe(named.object.value);
  expect(inGraph.subject.value).toBe(named.object.value);

  // The graph name is the only blank node of this quad.
  const [onlyGraph] = await parse('_:g { <urn:a> <urn:q> "x" }');
  expect(onlyGraph.graph.termType).toBe("BlankNode");
  expect(onlyGraph.graph.value).not.toBe("g");

  const [plain, nested] = await parse(
    "<urn:a> <urn:p> _:q . <urn:a> <urn:p> <<( <urn:x> <urn:y> _:q )>> .",
  );
  expect(nested.object.termType).toBe("Quad");
  const inner = (nested.object as unknown as rdfjs.Quad).object;
  expect(inner.value).toBe(plain.object.value);
  expect(inner.value).not.toBe("q");
});

test("labels are stable, valid, and don't grow when exported and imported", async () => {
  const [first] = await parse("<urn:a> <urn:p> [] .");
  expect(first.object.value).toBe("d33615f8673f884a08202eac279a1f2dcn0");
  const [second] = await parse(
    `<urn:a> <urn:p> _:${first.object.value} .`,
    "application/n-quads",
  );
  expect(second.object.value).toHaveLength(first.object.value.length);
});

test("quads passed as objects keep the caller's labels", async () => {
  const quads = await parse(ANN);
  const same = await materializeImportQuads({ kind: "quads", quads });
  expect(same).toEqual(quads);
});
