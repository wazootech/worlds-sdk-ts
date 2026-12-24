import {
  generatePlaceholders,
  type QuadRowPattern,
} from "@wazootech/worlds-sqlite/sql-core";

export { generatePlaceholders };

/** D1QuadPattern is a quad pattern; a null position matches any term. */
export type D1QuadPattern = QuadRowPattern;

export const DEFAULT_D1_MATCH_PAGE_SIZE = 1000;

export const D1_INSERT_QUAD_COLUMN_COUNT = 10;

/**
 * Keep quad writes to one row per statement. D1 has exhibited incorrect
 * parameter binding for multi-row INSERT OR REPLACE statements in batches;
 * D1BatchExecutor still groups these single-row statements atomically.
 */
export const D1_INSERT_QUAD_ROWS_PER_STATEMENT = 1;

export interface InsertQuadRow {
  quad_id: string;

  s: string;

  s_type: string;

  p: string;

  o: string;

  o_type: string;

  o_datatype?: string | null;

  o_lang?: string | null;

  /**
   * o_direction is a literal's base direction ("ltr" or "rtl"). Rows without
   * one leave the column out of the INSERT, so their SQL is what it was before
   * the column existed.
   */
  o_direction?: string | null;

  world_id?: string;

  /**
   * derived marks a row materialized by inference (1) instead of asserted (0).
   * Left undefined, the column is omitted from the INSERT, which keeps
   * databases without `quads.derived` working.
   */
  derived?: 0 | 1;

  g: string;

  g_type: string;
}

/** QuadRow is a row of `quads` as a query returns it. */
export type QuadRow = Record<string, unknown>;
