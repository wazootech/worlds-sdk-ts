import { expect, test } from "bun:test";
import { ShaclLimitError, ShaclViolationError } from "./shacl-errors.ts";
import { check, violationsOf, warningsOf } from "./shacl-test-helpers.ts";

const PERSON = `
  :PersonShape a sh:NodeShape ; sh:targetClass :Person ;
    sh:property [ sh:path :name ; sh:minCount 1 ; sh:maxCount 1 ] .`;

test("a world without shapes accepts anything", async () => {
  expect(await violationsOf({ add: ":a a :Person ." })).toEqual([]);
});

test("a write that breaks a shape is rejected with the details", async () => {
  const write = check({
    shapes: `:PersonShape a sh:NodeShape ; sh:targetClass :Person ;
      sh:property [ sh:path :age ; sh:datatype xsd:integer ; sh:message "Age is a number" ] .`,
    add: ':a a :Person ; :age "old" .',
  });
  const error = await write.catch((error: unknown) => error);
  expect(error).toBeInstanceOf(ShaclViolationError);
  expect((error as ShaclViolationError).violations).toEqual([
    {
      focusNode: "https://example.org/a",
      path: "https://example.org/age",
      value: "old",
      constraint: "Datatype",
      message: "Age is a number",
    },
  ]);
});

test("a write is checked together with what is stored", async () => {
  const stored = ':a a :Person ; :name "Ann" .';
  const write = { shapes: PERSON, stored };
  expect(await violationsOf({ ...write, add: ':a :name "Anna" .' })).toEqual([
    ":a :name MaxCount",
  ]);
  const remove = ':a :name "Ann" .';
  expect(await violationsOf({ ...write, remove })).toEqual([
    ":a :name MinCount",
  ]);
  const add = ':a :name "Anna" .';
  expect(await violationsOf({ ...write, add, remove })).toEqual([]);
});

test("a fact stated in two graphs counts once, and deleting one copy keeps it", async () => {
  const stored = ':a a :Person ; :name "Ann" . :g { :a :name "Ann" }';
  const write = { shapes: PERSON, stored };
  expect(await violationsOf({ ...write, add: ":a :age 4 ." })).toEqual([]);
  const remove = ':g { :a :name "Ann" }';
  expect(await violationsOf({ ...write, remove })).toEqual([]);
});

test("violations the world already had never block a write", async () => {
  const stored = ":old a :Person .";
  expect(await violationsOf({ addShapes: PERSON, stored })).toEqual([]);
  const write = { shapes: PERSON, stored };
  expect(await violationsOf({ ...write, add: ":old :age 4 ." })).toEqual([]);
  const add = ":old :age 4 . :new a :Person .";
  expect(await violationsOf({ ...write, add })).toEqual([
    ":new :name MinCount",
  ]);
});

test("a new link to a broken node is a new violation for the node that links", async () => {
  for (const rule of ["sh:node", "sh:property"]) {
    const write = {
      shapes: `:S sh:targetSubjectsOf :at ; sh:property [ sh:path :at ; ${rule} :City ] .
        :City sh:path :city ; sh:minCount 1 .`,
      stored: ":a :at :nowhere .",
    };
    expect(await violationsOf({ ...write, add: ":a :age 4 ." })).toEqual([]);
    expect(
      await violationsOf({ ...write, add: ":b :at :nowhere ." }),
    ).toHaveLength(1);
  }
});

test("shapes and data in one write are checked together", async () => {
  expect(
    await violationsOf({ addShapes: PERSON, add: ":a a :Person ." }),
  ).toEqual([":a :name MinCount"]);
});

test("a change far from the focus node is found", async () => {
  const write = {
    shapes: `:S a sh:NodeShape ; sh:targetClass :Person ;
      sh:property [ sh:path ( :worksFor [ sh:inversePath :owns ] ) ; sh:minCount 1 ] .`,
    stored: ":a a :Person ; :worksFor :org . :boss :owns :org .",
  };
  const path = ":worksFor/^:owns";
  expect(
    await violationsOf({ ...write, remove: ":boss :owns :org ." }),
  ).toEqual([`:a ${path} MinCount`]);
  const add = ":other :owns :org .";
  expect(await violationsOf({ ...write, add })).toEqual([]);
});

// Each write changes a fact of another node than the one that then breaks its shape.
const DISTANT: [
  constraint: string,
  shape: string,
  stored: string,
  write: object,
][] = [
  [
    "Class",
    "sh:path :boss ; sh:class :Boss",
    ":b a :Boss .",
    { remove: ":b a :Boss ." },
  ],
  [
    "Node",
    "sh:path :boss ; sh:node [ sh:property [ sh:path :name ; sh:minCount 1 ] ]",
    ':b :name "B" .',
    { remove: ':b :name "B" .' },
  ],
  [
    "Not",
    "sh:path :boss ; sh:not [ sh:class :Robot ]",
    "",
    { add: ":b a :Robot ." },
  ],
  [
    "Or",
    'sh:path :boss ; sh:or ( [ sh:class :Boss ] [ sh:property [ sh:path :name ; sh:hasValue "B" ] ] )',
    ':b :name "B" .',
    { remove: ':b :name "B" .' },
  ],
  [
    "Xone",
    "sh:path :boss ; sh:xone ( [ sh:class :Boss ] [ sh:class :Robot ] )",
    ":b a :Boss .",
    { add: ":b a :Robot ." },
  ],
  [
    "And",
    "sh:path :boss ; sh:and ( [ sh:class :Boss ] )",
    ":b a :Boss .",
    { remove: ":b a :Boss ." },
  ],
  [
    "QualifiedMinCount",
    "sh:path :boss ; sh:qualifiedValueShape [ sh:class :Boss ] ; sh:qualifiedMinCount 1",
    ":b a :Boss .",
    { remove: ":b a :Boss ." },
  ],
  [
    "Node",
    "sh:path :boss ; sh:node [ sh:closed true ]",
    "",
    { add: ":b :extra 1 ." },
  ],
  [
    "Node",
    "sh:path :boss ; sh:node [ sh:property [ sh:path :min ; sh:lessThan :max ] ]",
    ":b :min 1 ; :max 2 .",
    { add: ":b :max 0 ." },
  ],
];

for (const [constraint, shape, stored, write] of DISTANT) {
  test(`a change to another node is noticed through ${shape}`, async () => {
    const found = await violationsOf({
      shapes: `:S sh:targetNode :a ; sh:property [ ${shape} ] .`,
      stored: `:a :boss :b . ${stored}`,
      ...write,
    });
    expect(found).toEqual([`:a :boss ${constraint}`]);
  });
}

test("a change three steps away is noticed", async () => {
  const found = await violationsOf({
    shapes:
      ":S sh:targetNode :a ; sh:property [ sh:path ( :p :q :r ) ; sh:minCount 1 ] .",
    stored: ":a :p :b . :b :q :c . :c :r 1 .",
    remove: ":c :r 1 .",
  });
  expect(found).toEqual([":a :p/:q/:r MinCount"]);
});

test("a rule inside sh:and compares with the focus node, as the validator does", async () => {
  const found = await violationsOf({
    shapes:
      ":S sh:targetNode :a ; sh:property [ sh:path :boss ; sh:and ( [ sh:disjoint :rival ] ) ] .",
    stored: ":a :boss :b .",
    add: ":a :rival :b .",
  });
  expect(found).toEqual([":a :boss And"]);
});

test("a value shape counts the shapes of its siblings, which need no target", async () => {
  const digit = (shape: string) =>
    `sh:path :digit ; sh:qualifiedValueShape [ ${shape} ] ;
      sh:qualifiedValueShapesDisjoint true ; sh:qualifiedMinCount 1`;
  const found = await violationsOf({
    shapes: `:Hand sh:property :One, [ ${digit('sh:property [ sh:path :kind ; sh:hasValue "finger" ]')} ] .
      :One sh:targetNode :a ; ${digit("sh:class :Thumb")} .`,
    stored: ":a :digit :t . :t a :Thumb .",
    add: ':t :kind "finger" .',
  });
  expect(found).toEqual([":a :digit QualifiedMinCount"]);
});

test("facts in the shapes graph are not data", async () => {
  const shapes = `${PERSON} :a :name "Ann" .`;
  expect(await violationsOf({ shapes, add: ":a a :Person ." })).toEqual([
    ":a :name MinCount",
  ]);
});

test("a subclass counts, even when two classes contain each other", async () => {
  const write = {
    shapes: PERSON,
    stored: `:Boss rdfs:subClassOf :Worker . :Worker rdfs:subClassOf :Person .
      :Person rdfs:subClassOf :Boss .`,
  };
  expect(await violationsOf({ ...write, add: ":a a :Boss ." })).toEqual([
    ":a :name MinCount",
  ]);
  const shapes = `:S sh:targetSubjectsOf :boss ; sh:property [ sh:path :boss ; sh:class :Person ] .`;
  const links = { ...write, shapes };
  expect(await violationsOf({ ...links, add: ":a :boss :b ." })).toEqual([
    ":a :boss Class",
  ]);
  const add = ":a :boss :b . :b a :Worker .";
  expect(await violationsOf({ ...links, add })).toEqual([]);
});

test("a broken node counts each time it is reached, however often", async () => {
  // The validator alone passes a node after checking it 50 times.
  const parts = Array.from({ length: 80 }, (_, i) => `:part${i}`);
  const found = await violationsOf({
    shapes: `:S sh:targetNode :a ; sh:property [ sh:path :has ; sh:node :Part ] .
      :Part sh:property [ sh:path :at ; sh:node :Place ] .
      :Place sh:property [ sh:path :city ; sh:minCount 1 ] .`,
    add: parts
      .map((part) => `:a :has ${part} . ${part} :at :nowhere .`)
      .join(" "),
  });
  expect(found).toHaveLength(parts.length);
});

test("replacing a world checks only the new data and shapes", async () => {
  const context = { importMode: "replace" as const };
  const stored = ':a a :Person ; :name "Ann" .';
  const replace = { shapes: PERSON, stored, context };
  expect(await violationsOf({ ...replace, add: ":a a :Person ." })).toEqual([]);
  expect(
    await violationsOf({
      ...replace,
      addShapes: PERSON,
      add: ":a a :Person .",
    }),
  ).toEqual([":a :name MinCount"]);
});

test("warnings and deactivated shapes don't block a write", async () => {
  const add = ":a a :Person .";
  const warning = PERSON.replace(
    "sh:minCount 1",
    "sh:minCount 1 ; sh:severity sh:Warning",
  );
  expect(await violationsOf({ shapes: warning, add })).toEqual([]);
  expect(await warningsOf({ shapes: warning, add })).toEqual([
    "Warning :a :name MinCount",
  ]);
  const off = PERSON.replace(
    "a sh:NodeShape",
    "a sh:NodeShape ; sh:deactivated true",
  );
  expect(await violationsOf({ shapes: off, add })).toEqual([]);
});

test("only new warnings and info results are returned", async () => {
  const info = PERSON.replace(
    "sh:minCount 1",
    "sh:minCount 1 ; sh:severity sh:Info",
  );
  const add = ":a a :Person .";
  expect(await warningsOf({ shapes: info, add })).toEqual([
    "Info :a :name MinCount",
  ]);
  expect(
    await warningsOf({ shapes: info, stored: add, add: ":a a :Human ." }),
  ).toEqual([]);
  expect(
    await warningsOf({ shapes: PERSON, add: ':a a :Person ; :name "A" .' }),
  ).toEqual([]);
});

test("a write that adds no warning resolves with none", async () => {
  expect(await warningsOf({ add: ":a a :Person ." })).toEqual([]);
  expect(await warningsOf({ shapes: PERSON, addShapes: PERSON })).toEqual([]);
});

test("a write with a violation and a warning is refused with the violation", async () => {
  const shapes = `${PERSON}
    :Aged a sh:NodeShape ; sh:targetClass :Person ;
      sh:property [ sh:path :age ; sh:minCount 1 ; sh:severity sh:Warning ] .`;
  expect(await violationsOf({ shapes, add: ":a a :Person ." })).toEqual([
    ":a :name MinCount",
  ]);
});

test("a pattern that would hang JavaScript is answered at once", async () => {
  const shapes = `:S sh:targetSubjectsOf :code ; sh:property [ sh:path :code ; sh:pattern "^(a+)+$" ] .`;
  const code = `${"a".repeat(5_000)}!`;
  expect(await violationsOf({ shapes, add: `:a :code "${code}" .` })).toEqual([
    ":a :code Pattern",
  ]);
});

test("checking a large import takes time in step with its size", async () => {
  // Looking through all instances of a class for each node takes minutes here.
  const people = Array.from(
    { length: 10_000 },
    (_, i) => `:p${i} a :Person ; :name "${i}" .`,
  );
  expect(await violationsOf({ shapes: PERSON, add: people.join(" ") })).toEqual(
    [],
  );
}, 15_000);

test("a check that would read too much is refused", async () => {
  const stored = Array.from(
    { length: 30 },
    (_, i) => `:p${i} a :Person ; :at :org .`,
  );
  const write = check({
    shapes: `:S sh:targetClass :Person ; sh:property [ sh:path ( :at :city ) ; sh:maxCount 1 ] .`,
    stored: stored.join(" "),
    add: ':org :city "Rome" .',
    maxCheckedFacts: 20,
  });
  await expect(write).rejects.toBeInstanceOf(ShaclLimitError);
});
