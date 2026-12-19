import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { SearchIndexInterface } from "@/client/search-index/mod.ts";

const { literal, namedNode, quad } = DataFactory;

// More matching facts than the default limit of 100, so a filter that runs
// after the limit loses some of them.
const FACT_COUNT = 150;

const FIELDS = [
  ["subjects", "s"],
  ["predicates", "p"],
  ["graphs", "g"],
] as const;

/**
 * narrowFilterFacts are the facts checkNarrowFilters searches. The text of each
 * contains "bagels", and each has its own subject, predicate and graph.
 */
export const narrowFilterFacts: readonly rdfjs.Quad[] = Array.from(
  { length: FACT_COUNT },
  (_, index) =>
    quad(
      namedNode(`urn:s${index}`),
      namedNode(`urn:p${index}`),
      literal(`person ${index} likes bagels`),
      namedNode(`urn:g${index}`),
    ),
);

/**
 * checkNarrowFilters checks that search applies its filter before its result
 * limit. `index` holds narrowFilterFacts and nothing else, and `query` matches
 * all of them. It searches once per fact and filter, letting only that fact
 * through, and returns what went wrong; an empty list is a pass.
 */
export async function checkNarrowFilters(
  index: Pick<SearchIndexInterface, "search">,
  query: string,
): Promise<string[]> {
  const failures: string[] = [];
  for (const [field, prefix] of FIELDS) {
    const values = narrowFilterFacts.map((_, fact) => `urn:${prefix}${fact}`);
    for (const kind of ["include", "exclude"] as const) {
      let found = 0;
      for (const [fact, value] of values.entries()) {
        const filter = values.filter(
          (other) => (other === value) === (kind === "include"),
        );
        const { results } = await index.search({
          query,
          [kind]: { [field]: filter },
        });
        if (results?.some(({ subject }) => subject === `urn:s${fact}`)) found++;
      }
      if (found < FACT_COUNT) {
        failures.push(
          `${kind} ${field}: "${query}" found ${found} of ${FACT_COUNT} facts`,
        );
      }
    }
  }
  return failures;
}
