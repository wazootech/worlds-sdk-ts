import {
  buildQuadRowCountQuery,
  buildQuadRowMatchQuery,
  type QuadRowColumns,
  type QuadRowPattern,
  type QuadRowQuery,
} from "@wazootech/worlds-sqlite/sql-core";
import { blobTextColumn } from "../libsql-text-column.ts";

/** LibsqlQuadPattern is a quad pattern; a null position matches any term. */
export type LibsqlQuadPattern = QuadRowPattern;

/** LIBSQL_QUAD_COLUMNS names libsql's quads columns for the shared sql-core builders. */
const LIBSQL_QUAD_COLUMNS: QuadRowColumns = {
  id: "id",
  direction: "o_dir",
  select: `id, ${blobTextColumn("s")}, s_type, ${blobTextColumn("p")}, ${blobTextColumn("o")}, o_type, o_datatype, o_lang, o_dir, ${blobTextColumn("g")}, g_type`,
};

export const DEFAULT_LIBSQL_MATCH_PAGE_SIZE = 1000;

const BULK_INSERT_QUAD_COLUMN_COUNT = 11;

export const BULK_INSERT_QUAD_ROWS_PER_STATEMENT = 80;

export interface InsertQuadRow {
  quad_id: string;

  s: string;

  s_type: string;

  p: string;

  o: string;

  o_type: string;

  o_datatype?: string | null;

  o_lang?: string | null;

  /** o_dir is the base direction ("ltr" or "rtl") of a directional literal object, else null. */
  o_dir?: string | null;

  g: string;

  g_type: string;
}

export function generatePlaceholders(count: number): string {
  return Array(count).fill("?").join(", ");
}

export function buildDeleteQuadsByQuadIds(quadIds: string[]): {
  sql: string;
  args: string[];
} {
  const placeholders = generatePlaceholders(quadIds.length);
  return {
    sql: `DELETE FROM quads WHERE id IN (${placeholders})`,
    args: quadIds,
  };
}

export function buildSelectExistingQuadIds(quadIds: string[]): {
  sql: string;
  args: string[];
} {
  const placeholders = generatePlaceholders(quadIds.length);
  return {
    sql: `SELECT id FROM quads WHERE id IN (${placeholders})`,
    args: quadIds,
  };
}

/** buildMatchQuadsQuery reads one page of the quads matching a pattern, in id order. */
export function buildMatchQuadsQuery(
  pattern: LibsqlQuadPattern,
  pageOptions?: { afterQuadId?: string; limit?: number },
): QuadRowQuery {
  return buildQuadRowMatchQuery(pattern, LIBSQL_QUAD_COLUMNS, pageOptions);
}

/** buildCountQuadsQuery counts the quads matching a pattern. */
export function buildCountQuadsQuery(pattern: LibsqlQuadPattern): QuadRowQuery {
  return buildQuadRowCountQuery(pattern, LIBSQL_QUAD_COLUMNS);
}

export function buildInsertQuad(insertQuadOptions: InsertQuadRow): {
  sql: string;
  args: (string | null)[];
} {
  return buildBulkInsertQuads([insertQuadOptions])[0];
}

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
      .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .join(", ");
    const args: (string | null)[] = [];

    for (const insertQuadRow of rowBatch) {
      args.push(
        insertQuadRow.quad_id,
        insertQuadRow.s,
        insertQuadRow.s_type,
        insertQuadRow.p,
        insertQuadRow.o,
        insertQuadRow.o_type,
        insertQuadRow.o_datatype ?? null,
        insertQuadRow.o_lang ?? null,
        insertQuadRow.o_dir ?? null,
        insertQuadRow.g,
        insertQuadRow.g_type,
      );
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
      sql: `INSERT OR REPLACE INTO quads (id, s, s_type, p, o, o_type, o_datatype, o_lang, o_dir, g, g_type) VALUES ${valuePlaceholders}`,
      args,
    });
  }

  return statements;
}

export function buildWipeAllGraphDataStatements(): Array<{
  sql: string;
  args: [];
}> {
  return [
    { sql: "DELETE FROM chunks", args: [] },
    { sql: "DELETE FROM quads", args: [] },
  ];
}
