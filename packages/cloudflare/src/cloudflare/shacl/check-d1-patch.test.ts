import assert from "node:assert/strict";
import test from "node:test";
import {
  InvalidShapesError,
  ShaclLimitError,
  ShaclViolationError,
} from "@wazootech/worlds-sdk/shacl";
import { rejected } from "../../../test/thrown.ts";
import {
  dataRows,
  openWorld,
  PERSON_SHAPE,
  withD1,
} from "./shacl-test-helpers.ts";
import { OLD_SHAPES_GRAPH } from "./shapes-graph.ts";

const ANN = `ex:ann a ex:Person ; ex:name "Ann" .`;

test("a world without shapes stores anything", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.update(`INSERT DATA { ex:bob a ex:Person }`);
    assert.deepStrictEqual(await dataRows(d1), ["bob type Person"]);
  });
});

test("a write to a world without shapes costs one read more than no check", async () => {
  const reads = async (enabled: boolean) => {
    let count = 0;
    await withD1(async (d1) => {
      const database: typeof d1.database = {
        prepare: (sql) => {
          if (sql.startsWith("SELECT")) count++;
          return d1.database.prepare(sql);
        },
        batch: (statements) => d1.database.batch(statements),
        exec: (sql) => d1.database.exec(sql),
      };
      const { sdk } = await openWorld(
        { ...d1, database },
        { shacl: { enabled } },
      );
      count = 0;
      await sdk.sparql({ query: "INSERT DATA { <urn:a> <urn:b> <urn:c> }" });
    });
    assert.ok(count > 0);
    return count;
  };
  assert.deepStrictEqual(await reads(true), (await reads(false)) + 1);
});

test("an update and an import that break a shape write nothing", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ${ANN} }`);
    const stored = await dataRows(d1);

    const error = await rejected(
      () => world.update(`INSERT DATA { ex:bob a ex:Person ; ex:age 4 }`),
      ShaclViolationError,
    );
    assert.deepStrictEqual(error.violations.length, 1);
    await rejected(
      () => world.importTurtle(`ex:bob a ex:Person .`),
      ShaclViolationError,
    );
    // Removing a required fact and adding a second one both look at stored facts.
    await rejected(
      () => world.update(`DELETE DATA { ex:ann ex:name "Ann" }`),
      ShaclViolationError,
    );
    await rejected(
      () => world.update(`INSERT DATA { ex:ann ex:name "Anna" }`),
      ShaclViolationError,
    );
    assert.deepStrictEqual(await dataRows(d1), stored);

    await world.update(
      `DELETE { ?p ex:name ?n } INSERT { ?p ex:name "Anna" } WHERE { ?p ex:name ?n }`,
    );
    assert.deepStrictEqual(await dataRows(d1), [
      "ann name Anna",
      "ann type Person",
    ]);
  });
});

test("deleting a fact that isn't stored changes nothing", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ${ANN} }`);
    await world.update(`DELETE DATA { ex:ann ex:name "Someone else" }`);
    assert.deepStrictEqual((await dataRows(d1)).length, 2);
  });
});

test("shapes can be added to data that already breaks them", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.update(`INSERT DATA { ex:bob a ex:Person }`);
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ex:bob ex:age 4 }`);
    await world.update(`INSERT DATA { ex:bob ex:name "Bob" }`);
    await rejected(
      () => world.update(`DELETE DATA { ex:bob ex:name "Bob" }`),
      ShaclViolationError,
    );
  });
});

test("shapes that can't be used are refused", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await rejected(
      () => world.addShapes(`ex:S a sh:NodeShape ; sh:minCuont 1 .`),
      InvalidShapesError,
    );
  });
});

test("the write that makes the shapes too large is refused, and later ones are not", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    // sh:in lists are the plainest way to valid shapes of any size.
    const shape = (name: string, size: number) =>
      `ex:${name} a sh:NodeShape ; sh:targetNode ex:none ; sh:in (${" 1".repeat(size)} ) .`;
    await world.addShapes(shape("Big", 4_000));
    const error = await rejected(
      () => world.addShapes(shape("More", 1_000)),
      InvalidShapesError,
    );
    assert.match(error.message, /at most 10000 quads/);
    await world.addShapes("ex:Big a sh:NodeShape .");
    await world.update(`INSERT DATA { ${ANN} }`);
    // This makes exactly 10,000. Facts don't count, and neither do shapes the write removes.
    await world.addShapes(shape("Small", 997));
    await world.update(`INSERT DATA { ex:ann ex:age 4 }`);
    await world.update(`
      DELETE { GRAPH <${OLD_SHAPES_GRAPH}> { ex:Small sh:targetNode ex:none } }
      INSERT { GRAPH <${OLD_SHAPES_GRAPH}> { ex:Small sh:targetNode ex:nobody } }
      WHERE {}
    `);
  });
});

test("a world that already holds too many shapes takes no writes", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await d1.connection.execute({
      sql: `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10001)
        INSERT INTO quads (quad_id, s, s_type, p, o, o_type, g, g_type)
        SELECT i, 'urn:' || i, 'NamedNode', 'urn:p', 'urn:o', 'NamedNode', '${OLD_SHAPES_GRAPH}', 'NamedNode' FROM n`,
    });
    await rejected(
      () => world.update(`INSERT DATA { ${ANN} }`),
      InvalidShapesError,
    );
    await world.update(
      `DELETE DATA { GRAPH <${OLD_SHAPES_GRAPH}> { <urn:1> <urn:p> <urn:o> } }`,
    );
  });
});

test("the write that brings a world's first shapes is checked against them", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await rejected(
      () =>
        world.update(
          `INSERT DATA { ex:bob a ex:Person . GRAPH <${OLD_SHAPES_GRAPH}> { ${PERSON_SHAPE} } }`,
        ),
      ShaclViolationError,
    );
    assert.deepStrictEqual(await dataRows(d1), []);
  });
});

test("a replace import is checked against its own shapes only", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE);
    await world.importTurtle(`ex:bob a ex:Person .`, "replace");
    assert.deepStrictEqual(await dataRows(d1), ["bob type Person"]);
    await world.update(`INSERT DATA { ex:cat a ex:Person }`);
  });
});

test("enabled: false stores what breaks a shape, broken shapes included", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { shacl: { enabled: false } });
    await world.addShapes(`${PERSON_SHAPE} ex:S a sh:NodeShape ; sh:oops 1 .`);
    await world.update(`INSERT DATA { ex:bob a ex:Person }`);
    assert.deepStrictEqual(await dataRows(d1), ["bob type Person"]);
  });
});

test("maxCheckedFacts bounds what a check reads", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { shacl: { maxCheckedFacts: 1 } });
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ${ANN} }`);
    await rejected(
      () => world.update(`INSERT DATA { ex:ann ex:name "Anna" }`),
      ShaclLimitError,
    );
    const unlimited = await openWorld(d1, {
      shacl: { maxCheckedFacts: Infinity },
    });
    await rejected(
      () => unlimited.update(`INSERT DATA { ex:ann ex:name "Anna" }`),
      ShaclViolationError,
    );
  });
});

test("worlds in one database have their own shapes and facts", async () => {
  await withD1(async (d1) => {
    const strict = await openWorld(d1, { worldId: "strict" });
    const loose = await openWorld(d1, { worldId: "loose" });
    await strict.addShapes(PERSON_SHAPE);
    await loose.update(`INSERT DATA { ex:bob a ex:Person . ${ANN} }`);
    // The other world's name for Bob doesn't count here.
    await loose.update(`INSERT DATA { ex:bob ex:name "Bob" }`);
    await rejected(
      () => strict.update(`INSERT DATA { ex:bob a ex:Person }`),
      ShaclViolationError,
    );
    // Neither does its name for Ann, which would make two.
    await strict.update(`INSERT DATA { ex:ann a ex:Person ; ex:name "Anna" }`);
  });
});

test("quads that exclude filters out are not checked", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, {
      exclude: { predicates: ["http://example.org/name"] },
    });
    await world.addShapes(PERSON_SHAPE);
    await rejected(
      () => world.update(`INSERT DATA { ${ANN} }`),
      ShaclViolationError,
    );
  });
});

test("a delete that exclude filters out is not checked", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ${ANN} }`);
    const nameless = await openWorld(d1, {
      exclude: { predicates: ["http://example.org/name"] },
    });
    await nameless.update(`DELETE DATA { ex:ann ex:name "Ann" }`);
    assert.deepStrictEqual((await dataRows(d1)).length, 2);
  });
});

test("a database from before inference still takes checked writes", async () => {
  await withD1(async (d1) => {
    await openWorld(d1);
    await d1.connection.execute({
      sql: "ALTER TABLE quads DROP COLUMN derived",
    });
    const world = await openWorld(d1);
    await world.addShapes(PERSON_SHAPE);
    await world.update(`INSERT DATA { ${ANN} }`);
    await rejected(
      () => world.update(`INSERT DATA { ex:bob a ex:Person }`),
      ShaclViolationError,
    );
  });
});

test("what is inferred from shapes is not a shape", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { inference: { enabled: true } });
    // Inference turns ex:atLeast into sh:minCount, which would require a nickname.
    await world.update(`INSERT DATA {
      ex:bob a ex:Person .
      GRAPH <${OLD_SHAPES_GRAPH}> {
        ex:PersonShape a sh:NodeShape ; sh:targetClass ex:Person ;
          sh:property ex:Nickname .
        ex:Nickname sh:path ex:nickname ; ex:atLeast 1 .
        ex:atLeast rdfs:subPropertyOf sh:minCount .
      }
    }`);
    await world.update(`INSERT DATA { ex:cat a ex:Person }`);
  });
});

test("inferred quads count, whether a write adds or removes them", async () => {
  await withD1(async (d1) => {
    const world = await openWorld(d1, { inference: { enabled: true } });
    await world.addShapes(`
      ex:PetShape a sh:NodeShape ; sh:targetSubjectsOf ex:chip ;
        sh:class ex:Animal .
      ex:AnimalShape a sh:NodeShape ; sh:targetClass ex:Animal ;
        sh:property ex:AnimalName .
      ex:AnimalName sh:path ex:label ; sh:minCount 1 .
    `);
    await world.update(
      `INSERT DATA { ex:petOf rdfs:domain ex:Animal . ex:title rdfs:subPropertyOf ex:label }`,
    );
    // Rex is an animal only by inference, and so needs a label.
    await rejected(
      () => world.update(`INSERT DATA { ex:rex ex:petOf ex:ann }`),
      ShaclViolationError,
    );
    // The label is inferred too.
    await world.update(
      `INSERT DATA { ex:rex ex:petOf ex:ann ; ex:title "Rex" ; ex:chip 7 }`,
    );
    await rejected(
      () => world.update(`DELETE DATA { ex:rex ex:petOf ex:ann }`),
      ShaclViolationError,
    );
    await rejected(
      () => world.update(`DELETE DATA { ex:rex ex:title "Rex" }`),
      ShaclViolationError,
    );
    // Stating the inferred label first makes the same removal fine.
    await world.update(`INSERT DATA { ex:rex ex:label "Rex" }`);
    await world.update(`DELETE DATA { ex:rex ex:title "Rex" }`);
  });
});
