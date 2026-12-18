import { expect, test } from "bun:test";
import { FTS_STOPWORDS, queryWords } from "./query-words.ts";

test("queryWords drops stopwords and splits words where the tokenizer does", () => {
  expect(queryWords("Is it Ethan's covid-19 test? It's please!")).toStrictEqual(
    ["ethan s", "covid 19", "test"],
  );
});

test("queryWords keeps every word when all of them are stopwords", () => {
  expect(queryWords("what is the")).toStrictEqual(["what", "is", "the"]);
});

test("queryWords keeps Unicode letters and returns nothing for punctuation", () => {
  expect(queryWords("مرحبا")).toStrictEqual(["مرحبا"]);
  expect(queryWords("*** ??? !!!")).toStrictEqual([]);
  expect(queryWords("")).toStrictEqual([]);
});

test("FTS_STOPWORDS holds lowercase filler words", () => {
  expect(FTS_STOPWORDS.has("please")).toBe(true);
  expect(FTS_STOPWORDS.has("ethan")).toBe(false);
});
