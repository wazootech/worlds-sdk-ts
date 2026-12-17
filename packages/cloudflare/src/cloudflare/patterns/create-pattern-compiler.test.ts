import assert from "node:assert/strict";
import { test } from "node:test";
import { createPatternCompiler } from "./create-pattern-compiler.ts";

const compile = createPatternCompiler();

const ORDINARY: [pattern: string, flags: string, text: string][] = [
  ["^https://example\\.org/\\d+$", "", "https://example.org/42"],
  ["ann|bob", "i", "Bob and ANN"],
  ["(\\w+)@(\\w+)\\.com", "", "ann@example.com, bob@example.com"],
  ["^b.d$", "ms", "a\nb\nd"],
  ["^b$", "m", "a\nb\nc"],
  ["a*", "", "baac"],
  ["a*?", "", "baac"],
  ["", "", "abc"],
  ["\\bcat\\b", "", "cat concat cat"],
  ["[^a-c\\s]{2,3}", "", "abc defg hi"],
  ["\\u00e9|\\x41", "", "é A e"],
  ["\\/a\\/", "", "/a/b"],
  ["(a)|(b)", "", "ab"],
  ["\\p{Lu}", "u", "aÉb"],
  ["a", "g", "aa"],
  ["x{2,}", "", "xx xxx x"],
];
const REPLACEMENTS = ["", "-", "[$&]", "<$1>", "$2$1", "$$1", "$12", "$0", "$"];

for (const [pattern, flags, text] of ORDINARY) {
  test(`/${pattern}/${flags} works as in JavaScript`, () => {
    const matcher = compile(pattern, flags);
    assert.equal(matcher?.test(text), new RegExp(pattern, flags).test(text));
    assert.equal(matcher?.test("?"), new RegExp(pattern, flags).test("?"));
    const all = new RegExp(pattern, `${flags.replace("g", "")}g`);
    for (const replacement of REPLACEMENTS) {
      assert.equal(
        matcher?.replace(text, replacement),
        text.replace(all, replacement),
      );
    }
  });
}

test("an emoji is one character", () => {
  assert.equal(compile("^.$", "")?.test("😀"), true);
  assert.equal(compile(".", "")?.replace("a😀", "x"), "xx");
});

test("a malformed pattern or flag is an evaluation error", () => {
  assert.equal(compile("(", ""), undefined);
  assert.equal(compile("a", "x"), undefined);
});

const UNSUPPORTED: [pattern: string, flags: string, reason: RegExp][] = [
  ["(?=a)", "", /"\(\?=a\)" is not supported: invalid or unsupported/],
  ["(?<!a)b", "", /is not supported/],
  ["(a)\\1", "", /is not supported/],
  ["a", "y", /flag "y"/],
  ["(?:a{100}){100}", "", /is not supported/],
  ["[ab]{600}[cd]{600}", "", /too complex/],
  ["a".repeat(5_000), "", /"a{50}…" is not supported: too long/],
  [`${"(".repeat(1_900)}a${")".repeat(1_900)}`, "", /is not supported/],
];

for (const [pattern, flags, reason] of UNSUPPORTED) {
  test(`/${pattern.slice(0, 20)}/${flags} is refused with a reason`, () => {
    assert.throws(() => compile(pattern, flags), reason);
  });
}

test("the time a match takes follows the length of the text", () => {
  const text = `${"a".repeat(50_000)}!`;
  const start = performance.now();
  for (const pattern of ["^(a+)+$", "(a|aa)+$", "(.*)(.*)(.*)[xy]$"]) {
    assert.equal(compile(pattern, "")?.test(text), false);
  }
  assert.ok(performance.now() - start < 5_000);
});

test("a compiled pattern is kept, and old ones are dropped", () => {
  const compiler = createPatternCompiler();
  const first = compiler("a", "");
  assert.equal(compiler("a", ""), first);
  assert.notEqual(compiler("a", "i"), first);
  for (let i = 0; i < 200; i++) compiler(`a${i}`, "");
  assert.notEqual(compiler("a", ""), first);
});
