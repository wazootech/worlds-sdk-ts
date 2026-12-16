import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import SHACLValidator from "rdf-validate-shacl";
import { turtle, violationsOf } from "./shacl-test-helpers.ts";

// A write is checked by looking at a few nodes. These tests check the whole world
// with the validator alone, before and after random writes, and expect the same
// new violations. A node that the short way misses shows up as a difference.

const ROUNDS = Number(process.env.SHACL_ROUNDS ?? 40);

/** createRandom is a small seeded generator (mulberry32), so a failure repeats. */
function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)]!,
  };
}

type Random = ReturnType<typeof createRandom>;

/** TIME_LIMIT leaves two seconds a round, several times what one takes. */
const TIME_LIMIT = 60_000 + ROUNDS * 2_000;

/** WRITES is how many writes each random world and its shapes are tried with. */
const WRITES = 8;

const NODES = [..."abcdefgh"].map((n) => `:${n}`).concat("_:x", "_:y");
const PROPERTIES = [":p", ":q", ":r"];
const CLASSES = [":C", ":D", ":E"];
const VALUES = [
  ...NODES,
  ...NODES,
  ...NODES,
  "1",
  "2",
  "5",
  '"x"',
  '"hi"@en',
  '"ho"@en',
];

/** randomFact writes one fact, now and then in a named graph. */
function randomFact(random: Random): string {
  const subject = random.pick(NODES);
  const fact =
    random.next() < 0.3
      ? `${subject} a ${random.pick(CLASSES)}`
      : `${subject} ${random.pick(PROPERTIES)} ${random.pick(VALUES)}`;
  return random.next() < 0.2 ? `:g { ${fact} }` : `${fact} .`;
}

function randomPath(random: Random, depth = 0): string {
  const property = random.pick(PROPERTIES);
  if (depth > 1 || random.next() < 0.3) return property;
  const inner = () => randomPath(random, depth + 1);
  return random.pick([
    () => `[ sh:inversePath ${property} ]`,
    () => `( ${inner()} ${inner()} )`,
    () => `[ sh:alternativePath ( ${inner()} ${inner()} ) ]`,
    () => `[ sh:zeroOrOnePath ${inner()} ]`,
  ])();
}

/** randomRule writes one constraint; `level` keeps shapes from referring to themselves. */
function randomRule(random: Random, level: number, onPath: boolean): string {
  const nested = (path = false) =>
    `[ ${randomRules(random, level + 1, path)} ]`;
  const value = [
    () => `sh:class ${random.pick(CLASSES)}`,
    () => "sh:nodeKind sh:IRI",
    () => "sh:datatype xsd:integer",
    () => "sh:maxInclusive 3",
    () => 'sh:in ( :a :b 1 "x" )',
    () => `sh:equals ${random.pick(PROPERTIES)}`,
    () => `sh:disjoint ${random.pick(PROPERTIES)}`,
  ];
  const path = [
    () => `sh:minCount ${random.pick([1, 2])}`,
    () => `sh:maxCount ${random.pick([0, 1])}`,
    () => "sh:uniqueLang true",
    () =>
      `sh:hasValue ${random.pick(VALUES.filter((v) => !v.startsWith("_")))}`,
    () => `sh:lessThan ${random.pick(PROPERTIES)}`,
    () =>
      `sh:qualifiedValueShape ${nested()} ; sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1`,
  ];
  const shapes = [
    () => `sh:node ${nested()}`,
    () => `sh:not ${nested()}`,
    () => `sh:or ( ${nested()} ${nested()} )`,
    () => `sh:and ( ${nested()} ${nested()} )`,
    () => `sh:xone ( ${nested()} ${nested()} )`,
    () =>
      `sh:property [ sh:path ${randomPath(random)} ; ${randomRules(random, level + 1, true)} ]`,
  ];
  return random.pick([
    ...value,
    ...(onPath ? path : []),
    ...(level < 3 ? shapes : []),
  ])();
}

function randomRules(random: Random, level: number, onPath: boolean): string {
  const rules = [randomRule(random, level, onPath)];
  if (random.next() < 0.3) rules.push("sh:closed true");
  return rules.join(" ; ");
}

function randomShape(random: Random, name: string): string {
  const target = random.pick([
    `sh:targetClass ${random.pick(CLASSES)}`,
    `sh:targetClass ${random.pick(CLASSES)}`,
    `sh:targetNode ${random.pick([":a", ":b"])}`,
    `sh:targetSubjectsOf ${random.pick(PROPERTIES)}`,
    `sh:targetObjectsOf ${random.pick(PROPERTIES)}`,
    "a rdfs:Class, sh:NodeShape",
  ]);
  const path = `sh:property [ sh:path ${randomPath(random)} ; ${randomRules(random, 1, true)} ]`;
  const rules = random.next() < 0.7 ? path : randomRules(random, 1, false);
  return `${name} ${target} ; ${rules} .`;
}

const statement = (quad: rdfjs.Quad) =>
  [quad.graph, quad.subject, quad.predicate, quad.object]
    .map((term) => `${term.termType} ${term.value}`)
    .join(" ");

/**
 * wholeWorld lists every violation in a world, found with the validator alone. Its
 * keys include the checked node: a node that starts to share another node's
 * violation, through a link to the same broken node, has a new one.
 */
async function wholeWorld(shapes: string, data: rdfjs.Quad[]) {
  const validator = new SHACLValidator(new Store(turtle(shapes)));
  const world = new Store(
    data.map((q) => DataFactory.quad(q.subject, q.predicate, q.object)),
  );
  const found = new Map<string, string>();
  await validator.validate(world);
  for (const shape of validator.shapesGraph.shapesWithTarget) {
    for (const node of shape.getTargetNodes(validator.$data)) {
      // An engine keeps the results of every node it has checked.
      validator.validationEngine = validator.validationEngine.clone();
      const report = await validator.validateNode(world, node, shape.shapeNode);
      for (const result of report.results) {
        const { focusNode, sourceShape, path, value } = result;
        const component = result.sourceConstraintComponent?.value ?? "";
        const terms = [
          node,
          shape.shapeNode,
          focusNode,
          sourceShape,
          path,
          value,
        ];
        const key = terms.map((term) => `${term?.termType} ${term?.value}`);
        const focus = `${focusNode?.termType === "BlankNode" ? "_:" : ""}${focusNode?.value}`;
        const constraint = component.slice(component.indexOf("#") + 1);
        found.set(
          [component, ...key].join(" | "),
          `${focus} ${constraint.replace("ConstraintComponent", "")}`,
        );
      }
    }
  }
  return found;
}

/** removeFacts drops exact copies of facts; the same fact in another graph stays. */
function removeFacts(present: rdfjs.Quad[], gone: rdfjs.Quad[]): rdfjs.Quad[] {
  const removed = new Set(gone.map(statement));
  return present.filter((quad) => !removed.has(statement(quad)));
}

test(
  "a write is judged as if the whole world had been checked",
  async () => {
    let rejected = 0;
    for (let seed = 0; seed < ROUNDS; seed++) {
      const random = createRandom(seed);
      const facts = (count: number) =>
        Array.from({ length: count }, () => randomFact(random));
      const shapes = [":C", ":S"]
        .map((name) => randomShape(random, name))
        .join(" ");
      const stored = facts(16);
      if (random.next() < 0.5) stored.push(":D rdfs:subClassOf :C .");
      const present = turtle(stored.join(" "));
      const old = await wholeWorld(shapes, present);
      for (let round = 0; round < WRITES; round++) {
        const removing = round % 2 === 0;
        const remove = removing ? random.pick(stored.slice(0, 16)) : "";
        const add =
          removing && round % 4 === 0 ? "" : facts(1 + (round >> 2)).join(" ");
        const after = [...removeFacts(present, turtle(remove)), ...turtle(add)];
        const now = await wholeWorld(shapes, after);
        const expected = [...now].flatMap(([key, text]) =>
          old.has(key) ? [] : [text],
        );
        const write = { shapes, stored: stored.join(" "), add, remove };
        const found = (await violationsOf(write)).map((text) => {
          const words = text.split(" ");
          return `${words[0]} ${words.at(-1)}`.replace(
            /^:/,
            "https://example.org/",
          );
        });
        expect({ seed, write, found: [...new Set(found)].sort() }).toEqual({
          seed,
          write,
          found: [...new Set(expected)].sort(),
        });
        if (expected.length > 0) rejected++;
      }
    }
    // Both outcomes must be common, or the comparison proves little.
    expect(rejected).toBeGreaterThan((ROUNDS * WRITES) / 20);
    expect(rejected).toBeLessThan((ROUNDS * WRITES) / 2);
  },
  TIME_LIMIT,
);
