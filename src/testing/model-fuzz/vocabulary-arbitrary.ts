import fc from "fast-check";
import type { ModelIri, ModelLiteral } from "./model-types.ts";

const XSD = "http://www.w3.org/2001/XMLSchema#";

/** ModelFeatures switches off term kinds a backend declares it does not support. */
export interface ModelFeatures {
  /** tripleTerms generates RDF 1.2 triple terms as objects (default true). */
  tripleTerms?: boolean;
  /** directionalLiterals generates `"x"@en--rtl` literals (default true). */
  directionalLiterals?: boolean;
  /** nulCharacter puts U+0000 in literals (default true). */
  nulCharacter?: boolean;
}

/** Vocabulary is the small term pool one case draws from, so operations collide. */
export interface Vocabulary {
  iris: ModelIri[];
  predicates: ModelIri[];
  graphs: ModelIri[];
  literals: ModelLiteral[];
  /** blanks are blank node labels. */
  blanks: string[];
}

const iri = (value: string): ModelIri => ({ kind: "iri", value });

/** IRI_POOL mixes plain IRIs with ones a backend may store or escape wrongly. */
const IRI_POOL = [
  "http://example.org/a",
  "http://example.org/b",
  "urn:x:c",
  "http://example.org/café",
  "http://example.org/\u{1f600}",
  "http://example.org/a#frag",
  "http://example.org/q?x=1&y=2",
  "http://example.org/%20",
  "http://example.org/A",
].map(iri);

/** STRING_POOL holds text that escape, collation and Unicode bugs trip on. */
const STRING_POOL = [
  "",
  "a",
  "A",
  " ",
  '"',
  "\\",
  "\n",
  "\r\n",
  "\t",
  "\\u0041",
  "\\\\u0041",
  "'",
  "<>",
  "café",
  "café",
  "\u{1f600}",
  " ",
  "\u0001\u007f",
];

const TYPED: [string, string][] = [
  ["01", "integer"],
  ["1", "integer"],
  ["-0", "integer"],
  ["1.0", "decimal"],
  ["1e0", "double"],
  ["NaN", "double"],
  ["true", "boolean"],
  ["1", "boolean"],
  ["2026-12-07", "date"],
  ["abc", "integer"],
];

function literalArbitrary(features: ModelFeatures): fc.Arbitrary<ModelLiteral> {
  const pool =
    features.nulCharacter === false ? STRING_POOL : [...STRING_POOL, "\u0000"];
  const text = fc
    .oneof(
      { weight: 3, arbitrary: fc.constantFrom(...pool) },
      { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 4 }) },
    )
    .filter(
      (value) => features.nulCharacter !== false || !value.includes("\u0000"),
    );
  const lang = fc.constantFrom("en", "EN", "en-US", "de", "zh-Hant-TW");
  const kinds: fc.Arbitrary<ModelLiteral>[] = [
    text.map((value) => ({ kind: "literal", value })),
    text.map((value) => ({ kind: "literal", value, datatype: `${XSD}string` })),
    fc
      .tuple(text, lang)
      .map(([value, language]) => ({ kind: "literal", value, language })),
    fc.constantFrom(...TYPED).map(([value, type]) => ({
      kind: "literal",
      value,
      datatype: `${XSD}${type}`,
    })),
    text.map((value) => ({
      kind: "literal",
      value,
      datatype: "http://example.org/dt",
    })),
  ];
  if (features.directionalLiterals !== false) {
    const direction = fc.constantFrom<"ltr" | "rtl">("ltr", "rtl");
    kinds.push(
      fc.tuple(text, lang, direction).map(([value, language, dir]) => ({
        kind: "literal",
        value,
        language,
        direction: dir,
      })),
    );
  }
  return fc.oneof(...kinds);
}

const pick = (minLength: number, maxLength: number) =>
  fc.shuffledSubarray(IRI_POOL, { minLength, maxLength });

/** vocabularyArbitrary draws one case's term pool. */
export function vocabularyArbitrary(
  features: ModelFeatures,
): fc.Arbitrary<Vocabulary> {
  return fc.record({
    iris: pick(1, 3),
    predicates: pick(1, 2),
    graphs: pick(1, 2),
    literals: fc.array(literalArbitrary(features), {
      minLength: 1,
      maxLength: 4,
    }),
    blanks: fc.shuffledSubarray(["b1", "b2", "b3"], {
      minLength: 1,
      maxLength: 2,
    }),
  });
}
