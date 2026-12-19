import { expect, test } from "bun:test";
import { createMemoryWorldsSdk } from "@/memory/mod.ts";
import {
  checkNarrowFilters,
  narrowFilterFacts,
} from "./check-narrow-filters.ts";

async function openFacts() {
  const sdk = createMemoryWorldsSdk();
  await sdk.import({
    source: { kind: "quads", quads: [...narrowFilterFacts] },
  });
  return sdk;
}

test("checkNarrowFilters - the in-memory search passes", async () => {
  expect(await checkNarrowFilters(await openFacts(), "bagels")).toStrictEqual(
    [],
  );
});

test("checkNarrowFilters - a search that filters after its limit fails", async () => {
  const sdk = await openFacts();
  const all = await sdk.search({ query: "bagels" });
  const results = all.results!.slice(0, 100);
  const filtersLate: Parameters<typeof checkNarrowFilters>[0] = {
    search: ({ include, exclude }) =>
      Promise.resolve({
        results: results.filter(
          ({ subject, predicate, graph }) =>
            (include?.subjects?.includes(subject) ?? true) &&
            (include?.predicates?.includes(predicate) ?? true) &&
            (include?.graphs?.includes(graph) ?? true) &&
            !exclude?.subjects?.includes(subject) &&
            !exclude?.predicates?.includes(predicate) &&
            !exclude?.graphs?.includes(graph),
        ),
      }),
  };
  const found = `"bagels" found 100 of 150 facts`;
  expect(await checkNarrowFilters(filtersLate, "bagels")).toStrictEqual([
    `include subjects: ${found}`,
    `exclude subjects: ${found}`,
    `include predicates: ${found}`,
    `exclude predicates: ${found}`,
    `include graphs: ${found}`,
    `exclude graphs: ${found}`,
  ]);
});
