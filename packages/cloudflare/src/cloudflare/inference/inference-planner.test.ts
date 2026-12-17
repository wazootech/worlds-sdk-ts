import assert from "node:assert/strict";
import test from "node:test";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { DERIVED_GRAPH } from "@wazootech/reasoner";
import {
  DEFAULT_INFERENCE_LIMITS,
  InferenceSizeGuardError,
} from "./inference-limits.ts";
import { thrown } from "../../../test/thrown.ts";
import { quadKey } from "@/cloudflare/quad-key.ts";
import { planInference } from "./inference-planner.ts";

const { namedNode, literal, quad, defaultGraph } = DataFactory;

const RDF_TYPE = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const SUBCLASS = namedNode("http://www.w3.org/2000/01/rdf-schema#subClassOf");
const SUBPROPERTY = namedNode(
  "http://www.w3.org/2000/01/rdf-schema#subPropertyOf",
);
const ex = (name: string) => namedNode(`http://example.org/${name}`);

const dog = quad(ex("Dog"), SUBCLASS, ex("Animal"), defaultGraph());
const rex = quad(ex("rex"), RDF_TYPE, ex("Dog"), defaultGraph());
const rexAnimal = quad(ex("rex"), RDF_TYPE, ex("Animal"), defaultGraph());

const keys = (quads: Iterable<ReturnType<typeof quad>>) =>
  [...quads].map(quadKey);

test("insertion: extend yields the new entailment", () => {
  const plan = planInference({
    assertedBefore: [dog],
    deletions: [],
    insertions: [rex],
  });
  assert.deepStrictEqual(
    keys(plan.derivedToAdd).includes(quadKey(rexAnimal)),
    true,
  );
  assert.deepStrictEqual(plan.derivedToRemove, []);
});

test("deletion: retract yields what is no longer entailed", () => {
  const plan = planInference({
    assertedBefore: [dog, rex],
    deletions: [rex],
    insertions: [],
  });
  assert.deepStrictEqual(
    keys(plan.derivedToRemove).includes(quadKey(rexAnimal)),
    true,
  );
  assert.deepStrictEqual(plan.entailedDeletions, []);
});

test("retracting an asserted quad that is still derivable keeps it as derived", () => {
  const sub = [
    dog,
    quad(ex("Puppy"), SUBCLASS, ex("Dog"), defaultGraph()),
    quad(ex("Puppy"), SUBCLASS, ex("Animal"), defaultGraph()),
  ];
  // Puppy subClassOf Animal is asserted and also entailed through Dog.
  const redundant = sub[2]!;
  const plan = planInference({
    assertedBefore: sub,
    deletions: [redundant],
    insertions: [],
  });
  assert.deepStrictEqual(keys(plan.entailedDeletions), [quadKey(redundant)]);
  assert.deepStrictEqual(
    keys(plan.derivedToRemove).includes(quadKey(redundant)),
    false,
  );
});

test("deleting a quad that is only derived is ignored by the reasoner but reported as still entailed", () => {
  const plan = planInference({
    assertedBefore: [dog, rex],
    deletions: [rexAnimal],
    insertions: [],
  });
  assert.deepStrictEqual(plan.derivedToRemove, []);
  assert.deepStrictEqual(keys(plan.entailedDeletions), [quadKey(rexAnimal)]);
});

test("inserting a quad that is already asserted changes nothing", () => {
  const plan = planInference({
    assertedBefore: [dog, rex],
    deletions: [],
    insertions: [rex],
  });
  assert.deepStrictEqual(plan.derivedToAdd, []);
});

test("inserting a literal that differs from an asserted one only in direction is fresh", () => {
  const label = ex("label");
  const name = ex("name");
  const schema = quad(label, SUBPROPERTY, name, defaultGraph());
  const text = (direction: "ltr" | "rtl") =>
    literal("x", { language: "en", direction });
  const plan = planInference({
    assertedBefore: [schema, quad(ex("s"), label, text("ltr"), defaultGraph())],
    deletions: [],
    insertions: [quad(ex("s"), label, text("rtl"), defaultGraph())],
  });
  assert.deepStrictEqual(
    keys(plan.derivedToAdd).includes(
      quadKey(quad(ex("s"), name, text("rtl"), defaultGraph())),
    ),
    true,
  );
});

test("per-graph mode: a cross-graph entailment lands in the derived graph", () => {
  const schema = quad(ex("Dog"), SUBCLASS, ex("Animal"), ex("schema"));
  const data = quad(ex("rex"), RDF_TYPE, ex("Dog"), ex("data"));
  const plan = planInference({
    assertedBefore: [schema],
    deletions: [],
    insertions: [data],
  });
  const crossGraph = quad(ex("rex"), RDF_TYPE, ex("Animal"), DERIVED_GRAPH);
  assert.deepStrictEqual(
    keys(plan.derivedToAdd).includes(quadKey(crossGraph)),
    true,
  );
});

test("union mode lists the entailment in the default graph", () => {
  const schema = quad(ex("Dog"), SUBCLASS, ex("Animal"), ex("schema"));
  const data = quad(ex("rex"), RDF_TYPE, ex("Dog"), ex("data"));
  const plan = planInference({
    assertedBefore: [schema],
    deletions: [],
    insertions: [data],
    graphs: "union",
  });
  assert.deepStrictEqual(
    keys(plan.derivedToAdd).includes(quadKey(rexAnimal)),
    true,
  );
});

test("an inconsistency in the new closure is reported", () => {
  const DISJOINT = namedNode("http://www.w3.org/2002/07/owl#disjointWith");
  const plan = planInference({
    assertedBefore: [quad(ex("Cat"), DISJOINT, ex("Dog"), defaultGraph()), rex],
    deletions: [],
    insertions: [quad(ex("rex"), RDF_TYPE, ex("Cat"), defaultGraph())],
  });
  assert.deepStrictEqual(plan.inconsistencies.length > 0, true);
});

test("a write at the limit of work leaves room to delete", () => {
  const label = quad(ex("c0"), ex("label"), ex("c1"), defaultGraph());
  const next = ex("next");
  const transitive = quad(
    next,
    RDF_TYPE,
    namedNode("http://www.w3.org/2002/07/owl#TransitiveProperty"),
    defaultGraph(),
  );
  const links = Array.from({ length: 60 }, (_, i) =>
    quad(ex(`c${i}`), next, ex(`c${i + 1}`), defaultGraph()),
  );
  const world = [transitive, ...links, label];
  const accepts = (maxWork: number, deletions: typeof world) => {
    const stored = deletions.length > 0;
    try {
      planInference({
        assertedBefore: stored ? world : [],
        deletions,
        insertions: stored ? [] : world,
        limits: { ...DEFAULT_INFERENCE_LIMITS, maxWork },
      });
      return true;
    } catch (error) {
      assert.ok(error instanceof InferenceSizeGuardError);
      return false;
    }
  };
  let maxWork = 10_000;
  while (!accepts(maxWork, [])) maxWork = Math.ceil(maxWork * 1.02);
  assert.ok(maxWork > 100_000);
  for (const deleted of [label, links[30]!, transitive]) {
    assert.ok(accepts(maxWork, [deleted]), deleted.predicate.value);
  }
});

test("too little work to start reasoning is a limit too", () => {
  const error = thrown(
    () =>
      planInference({
        assertedBefore: [],
        deletions: [],
        insertions: [quad(ex("a"), ex("p"), ex("b"), defaultGraph())],
        limits: { ...DEFAULT_INFERENCE_LIMITS, maxWork: 10 },
      }),
    InferenceSizeGuardError,
  );
  assert.deepStrictEqual(error.limit, "maxWork");
});

test("a patch that only deletes reports the limit it was given", () => {
  const stored = [
    quad(ex("a"), ex("p"), ex("b"), defaultGraph()),
    quad(ex("b"), ex("p"), ex("c"), defaultGraph()),
    quad(
      ex("p"),
      RDF_TYPE,
      namedNode("http://www.w3.org/2002/07/owl#TransitiveProperty"),
      defaultGraph(),
    ),
  ];
  const error = thrown(
    () =>
      planInference({
        assertedBefore: stored,
        deletions: [stored[0]!],
        insertions: [],
        limits: { ...DEFAULT_INFERENCE_LIMITS, maxDerivedSize: 10 },
      }),
    InferenceSizeGuardError,
  );
  assert.deepStrictEqual([error.limit, error.maximum], ["maxDerivedSize", 20]);
});
