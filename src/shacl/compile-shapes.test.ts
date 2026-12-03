import { expect, test } from "bun:test";
import { InvalidShapesError } from "./shacl-errors.ts";
import { check, violationsOf } from "./shacl-test-helpers.ts";

/** problemsOf returns what is wrong with shapes that are about to be stored. */
async function problemsOf(addShapes: string, shapes = ""): Promise<string[]> {
  try {
    await check({ addShapes, shapes });
    return [];
  } catch (error) {
    if (!(error instanceof InvalidShapesError)) throw error;
    return error.problems.map((problem) =>
      problem.replaceAll("https://example.org/", ":"),
    );
  }
}

const REFUSED: [shape: string, problem: string][] = [
  [
    "sh:property [ sh:path :p ; sh:maxcount 1 ]",
    "sh:maxcount is not supported.",
  ],
  ["a sh:Nodeshape ; sh:nodeKind sh:IRI", "sh:Nodeshape is not supported."],
  ['sh:sparql [ sh:select "" ]', "sh:sparql is not supported."],
  ["sh:nodeKind sh:Iri", "sh:nodeKind must be sh:IRI or"],
  ["sh:minCount 1", "sh:minCount needs an sh:path (on :S)."],
  [
    "sh:property [ sh:minCount 1 ]",
    "sh:property needs a shape with an sh:path",
  ],
  [
    'sh:property [ sh:path :p ; sh:maxCount "one" ]',
    "sh:maxCount must be a whole number.",
  ],
  [
    "sh:property [ sh:path :p ; sh:maxCount 1, 2 ]",
    "sh:maxCount is set more than once.",
  ],
  ["sh:closed 1", "sh:closed must be true or false (on :S)."],
  ["sh:class :A, 4", "sh:class must be an IRI (on :S)."],
  ["sh:in :a", "sh:in must be a list (on :S)."],
  ["sh:or ( :Missing )", "sh:or refers to :Missing, which has no definition."],
  ["sh:node :S", "A shape refers to itself."],
  [
    "sh:property [ sh:path [ sh:zeroOrMorePath :p ] ; sh:minCount 1 ]",
    "Worlds does not support sh:zeroOrMorePath.",
  ],
  [
    "sh:property [ sh:path [ sh:inversePath ( :p :q ) ] ; sh:minCount 1 ]",
    "sh:inversePath must name one property.",
  ],
  [
    "sh:property [ sh:path :p ; sh:and ( [ sh:path :q ; sh:minCount 1 ] ) ]",
    "sh:and can't hold property shapes",
  ],
  ['sh:pattern "("', 'sh:pattern "(" can\'t be used: '],
  ['sh:pattern "(?=a)"', 'sh:pattern "(?=a)" can\'t be used: '],
  ['sh:pattern "a" ; sh:flags "y"', 'the flag "y" is not supported.'],
  [`sh:pattern "${"a".repeat(4_001)}"`, "it is too long"],
  ['sh:pattern "a{600}b{600}"', "it is too complex"],
  [
    "<http://www.w3.org/2002/07/owl#imports> <https://example.org/more>",
    "owl:imports is not supported",
  ],
];

for (const [shape, problem] of REFUSED) {
  test(`shapes with ${shape.slice(0, 80)} are refused`, async () => {
    const problems = await problemsOf(`:S ${shape} .`);
    expect(problems.join("\n")).toContain(problem);
  });
}

test("a shape that branches too much is refused instead of taking forever", async () => {
  const levels = Array.from(
    { length: 30 },
    (_, i) => `:S${i} sh:and ( :S${i + 1} [ sh:node :S${i + 1} ] ) .`,
  );
  expect(
    await problemsOf(`${levels.join(" ")} :S30 sh:nodeKind sh:IRI .`),
  ).toContain("A shape is too complex.");
});

test("a shape that uses every supported kind of rule is accepted", async () => {
  const shapes = `
    :S a sh:NodeShape ; sh:targetClass :P ; sh:targetNode :n ; sh:targetSubjectsOf :p ;
      sh:targetObjectsOf :q ; sh:closed false ; sh:ignoredProperties ( :z ) ; sh:node :T ;
      sh:property [ sh:path ( :p [ sh:inversePath :q ] ) ; sh:name "x" ; sh:minCount 0 ; sh:order 1 ] ,
        [ sh:path [ sh:alternativePath ( :p [ sh:zeroOrOnePath :q ] ) ] ; sh:maxLength 9 ; sh:severity sh:Info ] ,
        [ sh:path :r ; sh:languageIn ( "en" ) ; sh:uniqueLang true ; sh:pattern "^\\\\p{L}+$" ; sh:flags "i" ] .
    :T a sh:NodeShape ; sh:nodeKind sh:BlankNodeOrIRI ; sh:xone ( [ sh:hasValue :n ] [ sh:class :P ] ) .`;
  expect(await problemsOf(shapes)).toEqual([]);
  expect(await violationsOf({ shapes, add: ':n :r "héllo"@en .' })).toEqual([]);
});

test("a write to the data is refused while the stored shapes can't be used", async () => {
  const write = check({ shapes: ":S sh:sparql [] .", add: ":a :p 1 ." });
  await expect(write).rejects.toBeInstanceOf(InvalidShapesError);
});

test("shapes outside the shapes graph are ordinary data", async () => {
  const add = ":S sh:targetNode :a ; sh:maxcount 1 . :a :p 1 .";
  expect(await violationsOf({ add })).toEqual([]);
});
