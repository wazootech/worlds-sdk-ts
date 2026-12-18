import type * as rdfjs from "@rdfjs/types";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { QuadKey } from "./sqlite-quad-query-builder.ts";

/**
 * quadIdOf is the quad's content hash, its `quad_id`, or null for a quad the
 * hash cannot address (a triple term where the scheme has none).
 */
export function quadIdOf(quad: rdfjs.Quad): string | null {
  try {
    return hashQuad(quad);
  } catch {
    return null;
  }
}

/** BULK_INSERT_QUAD_COLUMN_COUNT is the column width of a quads INSERT. */
const BULK_INSERT_QUAD_COLUMN_COUNT = 6;

/** BULK_INSERT_QUAD_ROWS_PER_STATEMENT caps rows per INSERT statement. */
export const BULK_INSERT_QUAD_ROWS_PER_STATEMENT = 80;

/** InsertQuadRow is one parameterized quads-table row for bulk insertion. */
export interface InsertQuadRow {
  key: QuadKey;
  payload: string;

  /** quadId is the quad's content hash (see quadIdOf); omitted, the row has none. */
  quadId?: string | null;
}

/** buildInsertQuad builds a single-quad INSERT OR REPLACE statement. */
export function buildInsertQuad(insertQuadRow: InsertQuadRow): {
  sql: string;
  args: (string | null)[];
} {
  return buildBulkInsertQuads([insertQuadRow])[0];
}

/**
 * buildBulkInsertQuads builds INSERT OR REPLACE statements for quads rows,
 * batching at BULK_INSERT_QUAD_ROWS_PER_STATEMENT rows per statement to stay
 * under SQLite's host-parameter budget.
 */
export function buildBulkInsertQuads(
  insertQuadRows: InsertQuadRow[],
): Array<{ sql: string; args: (string | null)[] }> {
  if (insertQuadRows.length === 0) {
    return [];
  }

  const statements: Array<{ sql: string; args: (string | null)[] }> = [];

  for (
    let rowOffset = 0;
    rowOffset < insertQuadRows.length;
    rowOffset += BULK_INSERT_QUAD_ROWS_PER_STATEMENT
  ) {
    const rowBatch = insertQuadRows.slice(
      rowOffset,
      rowOffset + BULK_INSERT_QUAD_ROWS_PER_STATEMENT,
    );
    const valuePlaceholders = rowBatch
      .map(() => "(?, ?, ?, ?, ?, ?)")
      .join(", ");
    const args: (string | null)[] = [];

    for (const row of rowBatch) {
      args.push(...row.key, row.payload, row.quadId ?? null);
    }

    if (
      args.length >
      BULK_INSERT_QUAD_ROWS_PER_STATEMENT * BULK_INSERT_QUAD_COLUMN_COUNT
    ) {
      throw new Error(
        `buildBulkInsertQuads: batch exceeds SQLite host-parameter budget (${args.length})`,
      );
    }

    statements.push({
      sql: `INSERT OR REPLACE INTO quads (skey, pkey, okey, gkey, payload, quad_id) VALUES ${valuePlaceholders}`,
      args,
    });
  }

  return statements;
}
