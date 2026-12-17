import { blobTextColumn } from "../libsql-text-column.ts";
import { buildLibsqlQuadPatternWhereClause } from "./libsql-quad-pattern-where.ts";
import type { LibsqlQuadPattern } from "./libsql-quad-pattern-where.ts";

export { buildLibsqlQuadPatternWhereClause } from "./libsql-quad-pattern-where.ts";
export type {
  LibsqlQuadPattern,
  LibsqlQuadPatternWhereClause,
} from "./libsql-quad-pattern-where.ts";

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

export function buildMatchQuadsQuery(
  pattern: LibsqlQuadPattern,
  pageOptions?: { afterQuadId?: string; limit?: number },
): { sql: string; args: (string | null)[] } {
  const { conditions, args } = buildLibsqlQuadPatternWhereClause(pattern);

  if (pageOptions?.afterQuadId) {
    conditions.push("id > ?");
    args.push(pageOptions.afterQuadId);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  let limitClause = "";
  if (pageOptions?.limit != null) {
    limitClause = " LIMIT ?";
    args.push(String(Math.max(1, Math.floor(pageOptions.limit))));
  }

  return {
    sql: `SELECT id, ${blobTextColumn("s")}, s_type, ${blobTextColumn("p")}, ${blobTextColumn("o")}, o_type, o_datatype, o_lang, o_dir, ${blobTextColumn("g")}, g_type FROM quads ${whereClause} ORDER BY id ASC${limitClause}`,
    args,
  };
}

export function buildCountQuadsQuery(pattern: LibsqlQuadPattern): {
  sql: string;
  args: (string | null)[];
} {
  const { conditions, args } = buildLibsqlQuadPatternWhereClause(pattern);
  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  return {
    sql: `SELECT COUNT(*) AS count FROM quads ${whereClause}`,
    args,
  };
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
