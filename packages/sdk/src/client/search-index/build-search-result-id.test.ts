import { expect, test } from "bun:test";
import { buildSearchResultId } from "./build-search-result-id.ts";

const fact = {
  subject: "urn:ethan",
  predicate: "urn:name",
  graph: "",
  text: "Ethan is the explorer",
};

test("buildSearchResultId - stable across identical discovery facts", () => {
  expect(buildSearchResultId(fact)).toStrictEqual(
    buildSearchResultId({ ...fact }),
  );
});

test("buildSearchResultId - differs across texts and graphs", () => {
  const base = buildSearchResultId(fact);
  const otherText = buildSearchResultId({
    ...fact,
    text: "Ethan is the cartographer",
  });
  const namedGraph = buildSearchResultId({ ...fact, graph: "urn:g" });
  expect(base === otherText).toBe(false);
  expect(base === namedGraph).toBe(false);
});
