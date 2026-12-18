import { test } from "node:test";
import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { createClient } from "@libsql/client";
import { DataFactory } from "n3";
import type { QuadFilter } from "@wazootech/worlds-sdk";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { createLibsqlWorldsSdk } from "../create-libsql-sdk.ts";

const { literal, namedNode, quad } = DataFactory;

// More matching facts than the default limit of 100, so a filter that runs
// after the limit loses some of them.
const FACT_COUNT = 150;
const FIELDS = [
  ["subjects", "s"],
  ["predicates", "p"],
  ["graphs", "g"],
] as const;

const facts = Array.from({ length: FACT_COUNT }, (_, index) =>
  quad(
    namedNode(`urn:s${index}`),
    namedNode(`urn:p${index}`),
    literal(`person ${index} likes bagels`),
    namedNode(`urn:g${index}`),
  ),
);

/** allBut lists every fact's value for `prefix` except the one at `index`. */
const allBut = (prefix: string, index: number) =>
  facts
    .map((_, other) => `urn:${prefix}${other}`)
    .filter((_, other) => other !== index);

/**
 * countFound searches once per fact with a filter that lets only that fact
 * through, and counts the searches that find it.
 */
async function countFound(
  vectors: boolean,
  query: string,
): Promise<Record<string, number>> {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({
    client,
    ...(vectors
      ? { embeddingService: new FakeEmbeddingService(), vectorDimensions: 32 }
      : {}),
  });
  try {
    await sdk.import({ source: { kind: "quads", quads: facts } });
    const counts: Record<string, number> = {};
    for (const [field, prefix] of FIELDS) {
      for (const kind of ["include", "exclude"] as const) {
        let found = 0;
        for (let index = 0; index < FACT_COUNT; index++) {
          const values =
            kind === "include"
              ? [`urn:${prefix}${index}`]
              : allBut(prefix, index);
          const filter: QuadFilter = { [kind]: { [field]: values } };
          const { results } = await sdk.search({ query, ...filter });
          if (results?.some((result) => result.subject === `urn:s${index}`))
            found++;
        }
        counts[`${kind} ${field}`] = found;
      }
    }
    return counts;
  } finally {
    client.close();
  }
}

const everyFact = Object.fromEntries(
  FIELDS.flatMap(([field]) => [
    [`include ${field}`, FACT_COUNT],
    [`exclude ${field}`, FACT_COUNT],
  ]),
);

test("search - a narrow filter finds keyword matches outside the top results", async () => {
  assertEquals(await countFound(false, "bagels"), everyFact);
});

test("search - a narrow filter finds vector matches outside the top results", async () => {
  assertEquals(await countFound(true, "bagels"), everyFact);
  assertEquals(await countFound(true, "breakfast"), everyFact);
});
