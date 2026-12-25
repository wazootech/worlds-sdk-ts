import assert from "node:assert/strict";
import { test } from "node:test";
import { DERIVED_GRAPH as WRITTEN } from "@wazootech/reasoner";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  openWorld,
  PERSON_SHAPE,
  withD1,
} from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { atDerivedGraphs, DERIVED_GRAPHS } from "./derived-graphs.ts";

const { namedNode, quad } = DataFactory;
const ex = (name: string) => namedNode(`http://example.org/${name}`);
const TYPE = namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");

/** OTHER is the address that the installed reasoner does not write. */
const OTHER = DERIVED_GRAPHS.find((graph) => graph !== WRITTEN.value)!;
const on = { inference: { enabled: true } };

/** Rex is an animal only by both graphs together. */
const REX = `
  GRAPH ex:schema { ex:Dog rdfs:subClassOf ex:Animal }
  GRAPH ex:data { ex:rex a ex:Dog }
`;
const PREMISE = `GRAPH ex:data { ex:rex a ex:Dog }`;

/** animals lists the graphs where a node is stored as an animal, and if it is inferred. */
async function animals({ connection }: TestD1, name = "rex") {
  const { rows } = await connection.execute<{ g: string; derived: number }>({
    sql: "SELECT g, derived FROM quads WHERE s = ? AND o = ? ORDER BY g",
    args: [ex(name).value, ex("Animal").value],
  });
  return rows.map(({ g, derived }) => [g, derived]);
}

/** moveToOther stores what is in the derived graph as a reasoner that writes the other address would. */
async function moveToOther({ connection }: TestD1): Promise<void> {
  const { rows } = await connection.execute<Record<string, string>>({
    sql: "SELECT quad_id, s, p, o, o_type FROM quads WHERE g = ? AND derived = 1",
    args: [WRITTEN.value],
  });
  assert.ok(rows.length > 0);
  for (const { quad_id, s, p, o, o_type } of rows) {
    assert.strictEqual(o_type, "NamedNode");
    const moved = quad(
      namedNode(s!),
      namedNode(p!),
      namedNode(o!),
      namedNode(OTHER),
    );
    await connection.execute({
      sql: "UPDATE quads SET g = ?, quad_id = ? WHERE quad_id = ?",
      args: [OTHER, hashQuads([moved])[0], quad_id],
    });
  }
}

test("the reasoner writes one of the two addresses", () => {
  assert.deepStrictEqual(DERIVED_GRAPHS, [
    "https://wazoo.dev/ns/reasoner#derived",
    "https://schema.wazoo.dev/DerivedGraph",
  ]);
  assert.ok(DERIVED_GRAPHS.includes(WRITTEN.value));
});

test("a quad of the derived graph has two addresses, and any other has one", () => {
  const at = (graph: string) =>
    quad(ex("rex"), TYPE, ex("Animal"), namedNode(graph));
  for (const graph of DERIVED_GRAPHS) {
    const found = atDerivedGraphs(at(graph));
    assert.deepStrictEqual(
      found.map((each) => each.graph.value),
      DERIVED_GRAPHS,
    );
    for (const each of found) assert.ok(each.object.equals(ex("Animal")));
  }
  const elsewhere = at("urn:g");
  assert.deepStrictEqual(atDerivedGraphs(elsewhere), [elsewhere]);
});

for (const [name, move] of [
  ["the address the reasoner writes", false],
  ["the other address", true],
] as const) {
  test(`an inferred fact at ${name} goes with its premise`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, on);
      await world.update(`INSERT DATA { ${REX} }`);
      if (move) await moveToOther(d1);
      const graph = move ? OTHER : WRITTEN.value;
      assert.deepStrictEqual(await animals(d1), [[graph, 1]]);
      await world.update(`DELETE DATA { ${PREMISE} }`);
      assert.deepStrictEqual(await animals(d1), []);
    }));

  test(`deleting an inferred fact at ${name} does not lose it`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, on);
      await world.update(`INSERT DATA { ${REX} }`);
      if (move) await moveToOther(d1);
      const graph = move ? OTHER : WRITTEN.value;
      await world.update(
        `DELETE DATA { GRAPH <${graph}> { ex:rex a ex:Animal } }`,
      );
      assert.deepStrictEqual(await animals(d1), [[WRITTEN.value, 1]]);
    }));

  test(`a fact inferred at ${name} counts for shapes until it goes`, () =>
    withD1(async (d1) => {
      const world = await openWorld(d1, on);
      await world.addShapes(`
        ex:Chipped a sh:NodeShape ; sh:targetSubjectsOf ex:chip ;
          sh:class ex:Animal .
      `);
      await world.update(`INSERT DATA { ${REX} }`);
      if (move) await moveToOther(d1);
      await world.update(`INSERT DATA { ex:rex ex:chip 7 }`);
      await assert.rejects(
        world.update(`DELETE DATA { ${PREMISE} }`),
        /Animal/,
      );
    }));
}

test("a fact that the other address entails alone stays", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, on);
    const premises = "ex:Dog rdfs:subClassOf ex:Animal . ex:rex a ex:Dog";
    const both = DERIVED_GRAPHS.map(
      (graph) => `GRAPH <${graph}> { ${premises} }`,
    );
    await world.update(`INSERT DATA { ${both.join(" ")} }`);
    assert.strictEqual((await animals(d1)).length, 2);
    await world.update(
      `DELETE DATA { GRAPH <${WRITTEN.value}> { ex:rex a ex:Dog } }`,
    );
    assert.deepStrictEqual(await animals(d1), [[OTHER, 1]]);
  }));

test("a fact asserted at the other address stays", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, on);
    await world.update(
      `INSERT DATA { ${REX} GRAPH <${OTHER}> { ex:rex a ex:Animal } }`,
    );
    await world.update(`DELETE DATA { ${PREMISE} }`);
    assert.deepStrictEqual(await animals(d1), [[OTHER, 0]]);
  }));

test("what is inferred into shapes at the new address is not a shape", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1, on);
    // Inference turns ex:atLeast into sh:minCount, which would require a nickname.
    await world.addShapes(
      `ex:PersonShape a sh:NodeShape ; sh:targetClass ex:Person ; sh:property ex:Nickname .
       ex:Nickname sh:path ex:nickname ; ex:atLeast 1 .
       ex:atLeast rdfs:subPropertyOf sh:minCount .`,
      "https://schema.wazoo.dev/ShapesGraph",
    );
    await world.update(`INSERT DATA { ex:cat a ex:Person }`);
    await world.addShapes(PERSON_SHAPE, "https://schema.wazoo.dev/ShapesGraph");
    await assert.rejects(world.update(`INSERT DATA { ex:dan a ex:Person }`));
  }));
