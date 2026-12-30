import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { sanitizeFtsQuery } from "./fts-sanitize.ts";

test("sanitizeFtsQuery - strips punctuation, stopwords, and lowercases", () => {
  assertEquals(
    sanitizeFtsQuery("Ethan is the Explorer!"),
    '"ethan" OR "explorer"',
  );
  assertEquals(
    sanitizeFtsQuery("  multi   word  query  "),
    '"multi" OR "word" OR "query"',
  );
  assertEquals(sanitizeFtsQuery("!!!"), "");
  assertEquals(sanitizeFtsQuery("مرحبا"), '"مرحبا"');
  assertEquals(sanitizeFtsQuery('quote "phrase"'), '"quote" OR "phrase"');
});

test("sanitizeFtsQuery - splits a word where the tokenizer does", () => {
  const cases: Array<[string, string]> = [
    ["covid-19", '"covid 19"'],
    ["the covid-19 vaccine", '"covid 19" OR "vaccine"'],
    ["Ethan's dog", '"ethan s" OR "dog"'],
    ["(node.js),", '"node js"'],
    ["a--b__c", '"a b c"'],
    ['say"hi"', '"say hi"'],
    ["it's raining", '"raining"'],
    ["it's", '"it s"'],
    ["", ""],
  ];
  for (const [query, expected] of cases) {
    assertEquals(sanitizeFtsQuery(query), expected, query);
  }
});
