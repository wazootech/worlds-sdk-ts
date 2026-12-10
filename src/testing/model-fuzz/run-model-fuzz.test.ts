import { expect, test } from "bun:test";
import type { WorldsSdkInterface } from "@/client/client.ts";
import { createMemoryWorldsSdk } from "@/memory/create-memory-sdk.ts";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { canonicalQuads } from "./canonical-quads.ts";
import { formatModelFuzzReport, runModelFuzz } from "./run-model-fuzz.ts";
import type { ModelQuad } from "./model-types.ts";

/**
 * A small, seeded run of the model-based test, so CI stays fast and
 * deterministic. `bun run test:fuzz` runs it for many more cases with any
 * seed; backends run it with their own candidate.
 */
test("the in-memory store agrees with the model on random sequences", async () => {
  const report = await runModelFuzz({
    candidate: () => createMemoryWorldsSdk(),
    seed: 347,
    runs: 300,
  });
  expect(report.ok, formatModelFuzzReport(report)).toBe(true);
});

/** Override replaces some methods of a fresh in-memory WorldsSdk. */
type Override = (inner: WorldsSdkInterface) => Partial<WorldsSdkInterface>;

function buggy(override: Override): () => WorldsSdkInterface {
  return () => {
    const inner = createMemoryWorldsSdk();
    return {
      import: (request) => inner.import(request),
      export: (request) => inner.export(request),
      sparql: (request) => inner.sparql(request),
      search: (request) => inner.search(request),
      reindex: (request) => inner.reindex(request),
      provenance: (request) => inner.provenance(request),
      startHistory: () => inner.startHistory(),
      stopHistory: () => inner.stopHistory(),
      historyStart: () => inner.historyStart(),
      stateAt: (request) => inner.stateAt(request),
      erase: (request) => inner.erase(request),
      ...override(inner),
    };
  };
}

/** lostDelete drops DELETE DATA after an INSERT DATA in one request, the bug all five backends had. */
const lostDelete: Override = (inner) => ({
  sparql: (request) => {
    const parts = request.query.split(" ;\n");
    const kept = parts.filter(
      (part, i) =>
        !(
          part.startsWith("DELETE DATA") &&
          parts.slice(0, i).some((p) => p.startsWith("INSERT DATA"))
        ),
    );
    return inner.sparql({ ...request, query: kept.join(" ;\n") });
  },
});

/** lostDirection exports `"x"@en--rtl` as `"x"@en`. */
const lostDirection: Override = (inner) => ({
  export: async (request) => {
    const exported = await inner.export(request);
    if (exported.kind !== "quads") return exported;
    const quads = exported.quads.map((quad) => {
      const { object } = quad;
      if (object.termType !== "Literal" || !object.direction) return quad;
      const plain = DataFactory.literal(object.value, object.language);
      return DataFactory.quad(quad.subject, quad.predicate, plain, quad.graph);
    });
    return { kind: "quads", quads };
  },
});

for (const [name, override] of [
  ["a lost delete", lostDelete],
  ["a lost text direction", lostDirection],
] as const) {
  test(`the model-based test catches ${name}`, async () => {
    const report = await runModelFuzz({
      candidate: buggy(override),
      seed: 347,
      runs: 300,
    });
    expect(report.ok).toBe(false);
    expect(report.failure?.side, formatModelFuzzReport(report)).toBe(
      "candidate",
    );
  });
}

const iri = (value: string) => ({ kind: "iri", value }) as const;
const blank = (label: string) => ({ kind: "blank", label }) as const;
const p = iri("http://example.org/p");

test("canonicalQuads ignores blank node labels but not structure or duplicates", () => {
  const chain = (a: string, b: string): ModelQuad[] => [
    { subject: blank(a), predicate: p, object: blank(b) },
    { subject: blank(b), predicate: p, object: iri("http://example.org/o") },
  ];
  expect(canonicalQuads(chain("x", "y"))).toEqual(
    canonicalQuads(chain("m", "n")),
  );
  const fork: ModelQuad[] = [
    { subject: blank("x"), predicate: p, object: blank("y") },
    { subject: blank("x"), predicate: p, object: iri("http://example.org/o") },
  ];
  expect(canonicalQuads(chain("x", "y"))).not.toEqual(canonicalQuads(fork));
  const one: ModelQuad = {
    subject: iri("http://example.org/s"),
    predicate: p,
    object: blank("z"),
  };
  expect(canonicalQuads([one, one])).not.toEqual(canonicalQuads([one]));
});

test("canonicalQuads applies RDF's own term equalities", () => {
  const literal = (language: string) =>
    ({ kind: "literal", value: "x", language }) as const;
  const quad = (object: ModelQuad["object"]): ModelQuad => ({
    subject: iri("http://example.org/s"),
    predicate: p,
    object,
  });
  expect(canonicalQuads([quad(literal("EN"))])).toEqual(
    canonicalQuads([quad(literal("en"))]),
  );
  const typed = {
    kind: "literal",
    value: "x",
    datatype: "http://www.w3.org/2001/XMLSchema#string",
  } as const;
  expect(canonicalQuads([quad(typed)])).toEqual(
    canonicalQuads([quad({ kind: "literal", value: "x" })]),
  );
});
