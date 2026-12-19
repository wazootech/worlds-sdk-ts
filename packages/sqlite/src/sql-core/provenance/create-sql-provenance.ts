import type {
  ProvenanceQueryHandler,
  ProvenanceQueryRequest,
} from "@wazootech/worlds-sdk/quad-store";
import {
  querySqlProvenance,
  type StoredQuadWithId,
} from "./query-sql-provenance.ts";
import { SqlHistory, type SqlHistoryOptions } from "./sql-history.ts";
import { SqlProvenanceStore } from "./sql-provenance-store.ts";

/** StoredQuadPage is one page of stored quads and the cursor of the next, if any. */
export interface StoredQuadPage {
  quads: StoredQuadWithId[];
  next?: unknown;
}

/** CreateSqlProvenanceOptions are a store's reads for provenance queries and history. */
export interface CreateSqlProvenanceOptions extends SqlHistoryOptions {
  /** readPage reads up to `limit` quads matching the request's pattern, after the cursor `after`. */
  readPage: (
    request: ProvenanceQueryRequest,
    after: unknown,
    limit: number,
  ) => Promise<StoredQuadPage>;

  /** pageSize is the most quads `readPage` is asked for at once. */
  pageSize: number;

  /** chains set to false leaves the correction chains out of provenance queries. */
  chains?: boolean;
}

/** SqlProvenance is what a store adds to its SDK for provenance: the query handler and history. */
export interface SqlProvenance {
  provenance: ProvenanceQueryHandler;
  history: SqlHistory;
}

/**
 * createSqlProvenance returns a SQL store's provenance query handler and
 * history over the shared `provenance` and history tables. Pass both to
 * `WorldsSdk`.
 */
export function createSqlProvenance(
  options: CreateSqlProvenanceOptions,
): SqlProvenance {
  const provenanceStore = new SqlProvenanceStore(options);
  const matchQuads = async (request: ProvenanceQueryRequest) => {
    const limit = request.limit ?? Infinity;
    const quads: StoredQuadWithId[] = [];
    let after: unknown;
    for (;;) {
      const size = Math.min(options.pageSize, limit - quads.length);
      const page = await options.readPage(request, after, size);
      quads.push(...page.quads);
      if (page.next === undefined || quads.length >= limit) return quads;
      after = page.next;
    }
  };
  return {
    provenance: {
      provenanceQuery: (request) =>
        querySqlProvenance(request, {
          provenanceStore,
          matchQuads,
          chains: options.chains,
        }),
    },
    history: new SqlHistory(options),
  };
}
