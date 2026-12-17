import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceQueryResult,
} from "@wazootech/worlds-sdk/quad-store";
import type { ProvenanceOptions } from "@/cloudflare/d1-client-base-options.ts";
import { DEFAULT_D1_MATCH_PAGE_SIZE } from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import {
  matchD1StoredPages,
  type StoredQuad,
} from "@/cloudflare/rdfjs-store/match-d1-pages.ts";
import { chunk } from "./d1-provenance-sql.ts";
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
  const chains = options.provenance?.history !== false;
  const provenance = new D1ProvenanceStore(options);
  const quads = await matchQuads(request, options);
  const ids = quads.map(({ quadId }) => quadId);
  const results: ProvenanceQueryResult[] = [];
  for (const group of chunk(ids)) {
    const loaded = await provenance.load(group, chains);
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
