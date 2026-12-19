import type * as rdfjs from "@rdfjs/types";
import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
} from "@wazootech/worlds-sdk/quad-store";
import { chunkProvenanceIds } from "./provenance-sql.ts";
import type { SqlProvenanceStore } from "./sql-provenance-store.ts";

/** StoredQuadWithId is a quad read back with the ID it was stored under. */
export interface StoredQuadWithId {
  /**
   * quadId is the stored ID. Prefer it to hashing `quad`: a store that keeps
   * terms in columns can read back a quad that hashes to a different ID.
   */
  quadId: string;
  quad: rdfjs.Quad;
}

/** QuerySqlProvenanceOptions are what querySqlProvenance reads from. */
export interface QuerySqlProvenanceOptions {
  /** provenanceStore holds the records. */
  provenanceStore: SqlProvenanceStore;

  /** matchQuads reads the quads matching the request's pattern, no more than its limit. */
  matchQuads: (request: ProvenanceQueryRequest) => Promise<StoredQuadWithId[]>;

  /** chains set to false leaves the correction chains out: `history` comes back empty. */
  chains?: boolean;
}

/**
 * querySqlProvenance pairs each quad matching the pattern, up to the request's
 * limit, with its records and history. Quads written before provenance come
 * back with none.
 */
export async function querySqlProvenance(
  request: ProvenanceQueryRequest,
  options: QuerySqlProvenanceOptions,
): Promise<ProvenanceQueryResponse> {
  const chains = options.chains !== false;
  const quads = await options.matchQuads(request);
  const ids = quads.map(({ quadId }) => quadId);
  const results: ProvenanceQueryResult[] = [];
  for (const group of chunkProvenanceIds(ids)) {
    const loaded = await options.provenanceStore.load(group, chains);
    for (const quadId of group) {
      results.push({
        quadId,
        quad: quads[results.length]!.quad,
        records: await loaded.list({ quadId }),
        history: chains
          ? await loaded.history(quadId)
          : { quadId, supersedes: [], supersededBy: [] },
      });
    }
  }
  return { results };
}
