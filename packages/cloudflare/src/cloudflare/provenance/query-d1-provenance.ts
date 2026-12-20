import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
} from "@wazootech/worlds-sdk/quad-store";
import { querySqlProvenance } from "@wazootech/worlds-sqlite/sql-core";
import type { ProvenanceOptions } from "@/cloudflare/d1-client-base-options.ts";
import { DEFAULT_D1_MATCH_PAGE_SIZE } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import {
  matchD1StoredPages,
  type StoredQuad,
} from "@/cloudflare/rdfjs-store/match-d1-pages.ts";
import {
  D1ProvenanceStore,
  type D1ProvenanceStoreOptions,
} from "./d1-provenance-store.ts";

/** QueryD1ProvenanceOptions scopes a provenance query to one world. */
export interface QueryD1ProvenanceOptions extends D1ProvenanceStoreOptions {
  matchPageSize?: number;
  provenance?: ProvenanceOptions;
}

/** matchQuads reads the quads matching the pattern, fetching no page past the limit. */
async function matchQuads(
  request: ProvenanceQueryRequest,
  options: QueryD1ProvenanceOptions,
): Promise<StoredQuad[]> {
  const limit = request.limit ?? Infinity;
  const pageSize = options.matchPageSize ?? DEFAULT_D1_MATCH_PAGE_SIZE;
  const quads: StoredQuad[] = [];
  for await (const quad of matchD1StoredPages(
    options.connection,
    Math.min(pageSize, limit),
    options.worldId,
    request.subject,
    request.predicate,
    request.object,
    undefined,
    undefined,
    pageSize,
  )) {
    quads.push(quad);
    if (quads.length >= limit) break;
  }
  return quads;
}

/**
 * queryD1Provenance pairs each quad matching the pattern, up to the request's
 * limit, with its records and history. Quads written before the world opted in come back with none.
 * Records are found by the stored `quad_id`, not by hashing the quad read back,
 * which can differ from the one written (#114).
 */
export async function queryD1Provenance(
  request: ProvenanceQueryRequest,
  options: QueryD1ProvenanceOptions,
): Promise<ProvenanceQueryResponse> {
  return await querySqlProvenance(request, {
    provenanceStore: new D1ProvenanceStore(options),
    matchQuads: (pattern) => matchQuads(pattern, options),
    chains: options.provenance?.history !== false,
  });
}
