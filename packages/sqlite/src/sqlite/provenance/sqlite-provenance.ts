import type * as rdfjs from "@rdfjs/types";
import { termKey } from "@wazootech/sparql-engine/term";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import {
  createSqlProvenance,
  type PlanSqlProvenanceOptions,
  type SqlProvenance,
  type StoredQuadWithId,
} from "@/sql-core/mod.ts";
import { createSqliteCommitDialect } from "@/sqlite/commit/sqlite-commit-dialect.ts";
import {
  quadFromPayloadJson,
  quadToPayloadJson,
} from "@/sqlite/rdfjs-store/quad-payload.ts";
import {
  buildMatchQuadsQuery,
  DEFAULT_SQLITE_MATCH_PAGE_SIZE,
  type QuadKey,
  quadIdOf,
} from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";
import type { SqliteSearchQueryBuilder } from "@/sqlite/search-index/sqlite-search-query-builder.ts";
import type { SqliteConnectionDriver } from "@/sqlite/sqlite-connection-driver.ts";

/**
 * SQLITE_PROVENANCE is how the shared provenance SQL reads sqlite's `quads`
 * table: by `quad_id`, with a quad's position in its term keys, and the
 * removed quad's text kept as its payload.
 */
export const SQLITE_PROVENANCE: Required<
  Pick<
    PlanSqlProvenanceOptions,
    "table" | "positionOf" | "keepColumns" | "keepRow"
  >
> = {
  table: { id: "quad_id", position: ["skey", "pkey", "gkey"] },
  positionOf: ({ subject, predicate, graph }) => [
    termKey(subject),
    termKey(predicate),
    termKey(graph),
  ],
  keepColumns: ["payload"],
  keepRow: (quad) => [quadToPayloadJson(quad)],
};

/** SqliteProvenanceOptions are what sqlite's provenance and history read from. */
export interface SqliteProvenanceOptions {
  connection: SqliteConnectionDriver;

  /** store reads every stored quad, for a past state. */
  store: { match(): rdfjs.Stream<rdfjs.Quad> };

  /** searchQueryBuilder builds the chunk deletes of an erase. */
  searchQueryBuilder: SqliteSearchQueryBuilder;

  /** maxLookupChunkSize is the keys per deletion statement of an erase (default 800). */
  maxLookupChunkSize?: number;

  /** chains set to false leaves the correction chains out of provenance queries. */
  chains?: boolean;
}

/** storedQuadOf reads a quads row; a row with no ID has no records and is left out. */
function storedQuadOf(row: Record<string, unknown>): StoredQuadWithId[] {
  if (row.quad_id == null) return [];
  const quad = quadFromPayloadJson(String(row.payload));
  return [{ quadId: String(row.quad_id), quad }];
}

/**
 * createSqliteProvenance returns sqlite's provenance query handler and
 * history, both over the shared sql-core tables.
 */
export function createSqliteProvenance(
  options: SqliteProvenanceOptions,
): SqlProvenance {
  const { connection } = options;
  return createSqlProvenance({
    connection,
    chains: options.chains,
    pageSize: DEFAULT_SQLITE_MATCH_PAGE_SIZE,
    readPage: async ({ subject, predicate, object }, after, limit) => {
      const pattern = {
        subject: subject ?? null,
        predicate: predicate ?? null,
        object: object ?? null,
        graph: null,
      };
      const page = {
        afterKey: after as QuadKey | undefined,
        limit,
        withQuadId: true,
      };
      const { rows } = await connection.execute(
        buildMatchQuadsQuery(pattern, page),
      );
      const last = rows.at(-1);
      return {
        quads: rows.flatMap(storedQuadOf),
        next:
          rows.length < limit || !last
            ? undefined
            : [last.skey, last.pkey, last.okey, last.gkey].map(String),
      };
    },
    storedQuads: () => collectQuadsFromStream(options.store.match()),
    selectRemoved: { sql: "SELECT quad_id, payload FROM history_removed" },
    quadFromRow: (row) => quadFromPayloadJson(String(row.payload)),
    removeQuads: async (quads, statements) => {
      const dialect = createSqliteCommitDialect({
        searchQueryBuilder: options.searchQueryBuilder,
        keys: new Map(),
        lookupChunkSize: options.maxLookupChunkSize ?? 800,
      });
      const hashes = quads.map((quad) => quadIdOf(quad) ?? "");
      const keys = quads.map((quad, i) => dialect.keyOf(quad, hashes[i]!));
      await connection.batch([
        ...statements,
        ...(keys.length ? dialect.buildDeletions(keys, hashes) : []),
      ]);
    },
  });
}
