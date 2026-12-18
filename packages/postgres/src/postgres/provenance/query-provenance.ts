import type * as rdfjs from "@rdfjs/types";
import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
  ProvenanceStore,
} from "@wazootech/worlds-sdk/quad-store";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";

/** QuadMatcher is the part of a quad store a provenance query reads quads with. */
export interface QuadMatcher {
  getQuads(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): Promise<rdfjs.Quad[]>;
}

/**
 * queryProvenance pairs each quad matching the pattern, up to the request's
 * limit, with its records and correction history, as RdfjsQuadStore does.
 * Quads written before provenance was on come back with no records.
 */
export async function queryProvenance(
  store: QuadMatcher,
  provenanceStore: ProvenanceStore,
  request: ProvenanceQueryRequest,
): Promise<ProvenanceQueryResponse> {
  const quads = await store.getQuads(
    request.subject ?? null,
    request.predicate ?? null,
    request.object ?? null,
  );
  const results: ProvenanceQueryResult[] = [];
  for (const quad of quads.slice(0, request.limit)) {
    const quadId = hashQuad(quad);
    results.push({
      quadId,
      quad,
      records: await provenanceStore.list({ quadId }),
      history: await provenanceStore.history(quadId),
    });
  }
  return { results };
}
