import assert from "node:assert/strict";
import test from "node:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import * as sdk from "@wazootech/worlds-sdk/shacl";
import { createD1ShaclSource } from "./create-d1-shacl-source.ts";
import {
  openWorld,
  PERSON_SHAPE,
  recordStatements,
  withD1,
} from "./shacl-test-helpers.ts";
import { SHAPES_GRAPH, SHAPES_GRAPHS } from "./shapes-graph.ts";

const { namedNode } = DataFactory;
const ex = (name: string) => namedNode(`http://example.org/${name}`);
const names = (quads: rdfjs.Quad[]) =>
  quads
    .map((quad) => `${quad.subject.value} ${quad.object.value}`)
    .map((text) => text.replaceAll("http://example.org/", ""))
    .sort();

test("the shapes graph is the SDK's", () => {
  assert.deepStrictEqual(SHAPES_GRAPH, sdk.SHAPES_GRAPH);
  assert.deepStrictEqual(SHAPES_GRAPHS, sdk.SHAPES_GRAPHS);
});

test("outgoing and incoming read data, never shapes", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { worldId: "w" });
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA {
      ex:a ex:p ex:b ; ex:q ex:c . ex:b ex:p ex:c .
      GRAPH ex:g { ex:a ex:p ex:d }
      GRAPH <${SHAPES_GRAPHS[0]}> { ex:a ex:p ex:c }
      GRAPH <${SHAPES_GRAPHS[1]}> { ex:a ex:p ex:c }
    }`);
    const source = createD1ShaclSource({
      connection: d1.connection,
      worldId: "w",
    });
    const limit = 10;
    const subjects = [ex("a"), ex("b"), ex("a")];
    assert.deepStrictEqual(names(await source.outgoing({ subjects, limit })), [
      "a b",
      "a c",
      "a d",
      "b c",
    ]);
    const predicates = ["http://example.org/q"];
    assert.deepStrictEqual(
      names(await source.outgoing({ subjects, predicates, limit })),
      ["a c"],
    );
    assert.deepStrictEqual(
      names(
        await source.incoming({
          objects: [ex("c"), ex("d")],
          predicate: "http://example.org/p",
          limit,
        }),
      ),
      ["a d", "b c"],
    );
    assert.deepStrictEqual(
      (await source.outgoing({ subjects, limit: 2 })).length,
      3,
      "one over the limit tells the check to stop",
    );
  });
});

test("long lists are split over statements, and reading stops past the limit", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.update(`INSERT DATA { ex:n1 ex:p 1 . ex:n4500 ex:p 2 }`);
    const statements = recordStatements(d1);
    const source = createD1ShaclSource({ connection: d1.connection });
    const subjects = Array.from({ length: 4501 }, (_, i) => ex(`n${i}`));

    const found = await source.outgoing({ subjects, limit: 10 });
    assert.deepStrictEqual(found.length, 2);
    assert.deepStrictEqual(statements.length, 3);

    statements.length = 0;
    await source.outgoing({ subjects, limit: 0 });
    assert.deepStrictEqual(statements.length, 1);

    // The first statement finds exactly the limit, so the last one still has to run.
    const over = await source.outgoing({ subjects, limit: 1 });
    assert.deepStrictEqual(over.length, 2);

    statements.length = 0;
    const long = ["x", "y", "z"].map((end) => ex("l".repeat(250_000) + end));
    await source.outgoing({ subjects: long, limit: 10 });
    assert.deepStrictEqual(statements.length, 3);
  });
});

test("every read is answered from an index", async () => {
  for (const worldId of [undefined, "w"]) {
    await withD1(async (d1) => {
      await openWorld(d1, { worldId });
      const statements = recordStatements(d1);
      const source = createD1ShaclSource({
        connection: d1.connection,
        worldId,
      });
      const predicate = "http://example.org/p";
      await source.shapes();
      await source.outgoing({ subjects: [ex("a")], limit: 5 });
      await source.outgoing({
        subjects: [ex("a")],
        predicates: [predicate],
        limit: 5,
      });
      await source.incoming({ objects: [ex("a")], predicate, limit: 5 });

      const plans: string[] = [];
      for (const { sql, args } of statements.slice(0, 4)) {
        const { rows } = await d1.connection.execute<{ detail: string }>({
          sql: `EXPLAIN QUERY PLAN ${sql}`,
          args,
        });
        plans.push(rows.map((row) => row.detail).join("; "));
      }
      // The world index of graphs finds the same rows as idx_quads_shapes, and
      // SQLite prefers it. Without the world indexes it still uses the older one.
      assert.match(
        plans[0]!,
        worldId
          ? /INDEX idx_quads_world_graph [(]world_id=[?] AND g=[?][)]/
          : /INDEX idx_quads_gpso [(]g=/,
      );
      for (const plan of plans.slice(1)) {
        assert.match(plan, /SEARCH quads USING (COVERING )?INDEX idx_quads_/);
        assert.doesNotMatch(plan, /SCAN quads/);
      }
    });
  }
});
