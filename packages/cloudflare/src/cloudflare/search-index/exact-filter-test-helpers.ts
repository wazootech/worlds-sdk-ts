import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { LimitedVectorize } from "./limited-vectorize.ts";
import type { VectorizeIndexLike } from "./vector-search/mod.ts";

const { defaultGraph, literal, namedNode, quad } = DataFactory;

/** fact makes a fact whose text is `distance` away from every query. */
export const fact = (
  distance: number,
  subject: string,
  predicate = "urn:p",
  graph?: string,
) =>
  quad(
    namedNode(subject),
    namedNode(predicate),
    literal(`distance ${distance}`),
    graph ? namedNode(graph) : defaultGraph(),
  );

/** scoreAt is the score of a fact at `distance`. */
export const scoreAt = (distance: number) => 1 / Math.sqrt(1 + distance ** 2);

/**
 * createExactFilterWorld stores `quads` in a world that returns
 * `candidateCount` candidates per search, three by default. No query shares a
 * word with a fact, so only vectors match.
 */
export async function createExactFilterWorld(
  quads: ReturnType<typeof fact>[],
  vectorize: VectorizeIndexLike = new LimitedVectorize(),
  candidateCount = 3,
) {
  const d1 = await createTestD1();
  const sdk = await createCloudflareWorldsSdk({
    database: d1.database,
    worldId: "w_00000000000000000000000001",
    candidateCount,
    vectorize,
    vectorDimensions: 2,
    embeddingService: {
      embed: async (texts: string[]) =>
        texts.map((text) => [
          1,
          Number(/^distance (.*)$/.exec(text)?.[1] ?? 0),
        ]),
    },
  });
  await sdk.import({ source: { kind: "quads", quads } });
  return {
    d1,
    sdk,
    /** search returns the subject and score of each result. */
    search: async (filter: Partial<SearchRequest>) => {
      const { results } = await sdk.search({ query: "breakfast", ...filter });
      return (results ?? []).map(({ subject, score }) => [subject, score]);
    },
  };
}
