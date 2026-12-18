import type * as rdfjs from "@rdfjs/types";
import type {
  ProvenanceQueryHandler,
  ProvenanceQueryRequest,
} from "@wazootech/worlds-sdk/quad-store";
import {
  collectQuadsFromStream,
  hashQuad,
} from "@wazootech/worlds-sdk/quad-store";
import {
  type QuadsTableShape,
  querySqlProvenance,
  SqlHistory,
  SqlProvenanceStore,
  type StoredQuadWithId,
} from "@wazootech/worlds-sqlite/sql-core";
import { buildDeletionStatementsChunked } from "@/libsql/commit-patch-statements.ts";
import { normalizeToSqlStatement } from "@/libsql/libsql-batch-executor.ts";
import type { LibsqlConnectionDriver } from "@/libsql/libsql-connection-driver.ts";
import { quadFromLibsqlRow } from "@/libsql/libsql-quad-row.ts";
import { blobTextColumn } from "@/libsql/libsql-text-column.ts";
import {
  buildMatchQuadsQuery,
  DEFAULT_LIBSQL_MATCH_PAGE_SIZE,
} from "@/libsql/quad-store/libsql-quad-query-builder.ts";
import type { LibsqlSearchQueryBuilder } from "@/libsql/search-index/libsql-search-query-builder.ts";

/** LIBSQL_QUADS_TABLE names the columns of libsql's `quads` table that the provenance SQL reads. */
export const LIBSQL_QUADS_TABLE: QuadsTableShape = {
  id: "id",
  position: ["s", "p", "g"],
};

/** LIBSQL_ROW_COLUMNS are the columns a removed quad's text keeps, as in the `quads` table. */
export const LIBSQL_ROW_COLUMNS = [
  "s",
  "s_type",
  "p",
  "o",
  "o_type",
  "o_datatype",
  "o_lang",
  "o_dir",
  "g",
  "g_type",
] as const;

/** TEXT_COLUMNS are read as BLOBs, so a value holding U+0000 comes back whole. */
const TEXT_COLUMNS = new Set(["s", "p", "o", "g"]);

/** LibsqlProvenanceOptions are what libsql's provenance and history read from. */
export interface LibsqlProvenanceOptions {
  connection: LibsqlConnectionDriver;

  /** store reads every stored quad, for a past state. */
  store: { match(): rdfjs.Stream<rdfjs.Quad> };

  /** searchQueryBuilder builds the chunk deletes of an erase. */
  searchQueryBuilder: LibsqlSearchQueryBuilder;

  /** maxLookupChunkSize is the ids per IN clause of an erase (default 800). */
  maxLookupChunkSize?: number;

  /** history set to false leaves the correction chains out of provenance queries. */
  chains?: boolean;
}

/** matchStoredQuads reads the quads matching a pattern with their stored ids, up to the limit. */
async function matchStoredQuads(
  connection: LibsqlConnectionDriver,
  request: ProvenanceQueryRequest,
): Promise<StoredQuadWithId[]> {
  const limit = request.limit ?? Infinity;
  const pattern = {
    subject: request.subject ?? null,
    predicate: request.predicate ?? null,
    object: request.object ?? null,
    graph: null,
  };
  const quads: StoredQuadWithId[] = [];
  let afterQuadId: string | undefined;
  for (;;) {
    const pageSize = Math.min(
      DEFAULT_LIBSQL_MATCH_PAGE_SIZE,
      limit - quads.length,
    );
    const { rows } = await connection.execute(
      buildMatchQuadsQuery(pattern, { afterQuadId, limit: pageSize }),
    );
    for (const row of rows) {
      quads.push({ quadId: String(row.id), quad: quadFromLibsqlRow(row) });
    }
    if (rows.length < pageSize || quads.length >= limit) return quads;
    afterQuadId = String(rows.at(-1)!.id);
  }
}

/**
 * createLibsqlProvenance returns libsql's provenance query handler and
 * history, both over the shared sql-core tables.
 */
export function createLibsqlProvenance(options: LibsqlProvenanceOptions): {
  provenance: ProvenanceQueryHandler;
  history: SqlHistory;
} {
  const { connection } = options;
  const provenanceStore = new SqlProvenanceStore({ connection });
  const columns = LIBSQL_ROW_COLUMNS.map((column) =>
    TEXT_COLUMNS.has(column) ? blobTextColumn(column) : column,
  );
  return {
    provenance: {
      provenanceQuery: (request) =>
        querySqlProvenance(request, {
          provenanceStore,
          matchQuads: (pattern) => matchStoredQuads(connection, pattern),
          chains: options.chains,
        }),
    },
    history: new SqlHistory({
      connection,
      storedQuads: () => collectQuadsFromStream(options.store.match()),
      selectRemoved: {
        sql: `SELECT quad_id, ${columns.join(", ")} FROM history_removed`,
      },
      quadFromRow: quadFromLibsqlRow,
      removeQuads: async (quads, statements) => {
        const ids = quads.flatMap((quad) => idOf(quad) ?? []);
        const deletions = buildDeletionStatementsChunked(
          ids,
          options.searchQueryBuilder,
          options.maxLookupChunkSize ?? 800,
        );
        await connection.batch([
          ...statements,
          ...deletions.map(normalizeToSqlStatement),
        ]);
      },
    }),
  };
}

/** idOf is a quad's ID, or null for one libsql cannot store. */
function idOf(quad: rdfjs.Quad): string | null {
  try {
    return hashQuad(quad);
  } catch {
    return null;
  }
}
