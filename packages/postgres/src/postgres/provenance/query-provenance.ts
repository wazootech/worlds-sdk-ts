import type * as rdfjs from "@rdfjs/types";
import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
  ProvenanceStore,
} from "@wazootech/worlds-sdk/quad-store";
import { idOf } from "./record-commit.ts";

/** QuadMatcher is the part of a quad store a provenance query reads quads with. */
export interface QuadMatcher {
  matchPages(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): AsyncIterable<rdfjs.Quad>;
}

/**
 * queryProvenance pairs each quad matching the pattern, up to the request's
 * limit, with its records and correction history, as RdfjsQuadStore does.
 * It stops reading at the limit.
 * Quads written before provenance was on come back with no records. A quad
 * without an ID (see idOf) cannot have any, so it is left out.
 */
export async function queryProvenance(
  store: QuadMatcher,
  provenanceStore: ProvenanceStore,
  request: ProvenanceQueryRequest,
): Promise<ProvenanceQueryResponse> {
  const limit = request.limit ?? Infinity;
  const quads = store.matchPages(
    request.subject ?? null,
    request.predicate ?? null,
    request.object ?? null,
  );
  const results: ProvenanceQueryResult[] = [];
  for await (const quad of quads) {
    const quadId = idOf(quad);
    if (quadId === null) continue;
    results.push({
      quadId,
      quad,
      records: await provenanceStore.list({ quadId }),
      history: await provenanceStore.history(quadId),
    });
    if (results.length >= limit) break;
  }
  return { results };
}
