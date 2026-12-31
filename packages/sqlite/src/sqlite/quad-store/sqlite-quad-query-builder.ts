import type * as rdfjs from "@rdfjs/types";
import { termKey } from "@wazootech/sparql-engine/term";

export {
  BULK_INSERT_QUAD_ROWS_PER_STATEMENT,
  buildBulkInsertQuads,
  buildInsertQuad,
  type InsertQuadRow,
  quadIdOf,
} from "./sqlite-quad-insert.ts";

/** SqliteQuadPattern is a four-position RDF quad pattern with nullable terms. */
export interface SqliteQuadPattern {
  subject: rdfjs.Term | null;
  predicate: rdfjs.Term | null;
  object: rdfjs.Term | null;
  graph: rdfjs.Term | null;
}

/**
 * QuadKey is the four term-equality keys (skey/pkey/okey/gkey) that
 * composite-key a row in the L1 quads table.
 */
export type QuadKey = [string, string, string, string];

/**
 * quadKeyFor builds the composite key for a quad (the same key
 * SqliteStore uses for row identity and RDF term equality).
 */
export function quadKeyFor(quad: rdfjs.Quad): QuadKey {
  return [
    termKey(quad.subject),
    termKey(quad.predicate),
    termKey(quad.object),
    termKey(quad.graph),
  ];
}

/**
 * quadKeyString encodes a QuadKey as a single comparable string. It is JSON,
 * not a join on a separator: a position key can hold any character (a
 * literal's value is kept as is), so only an escaping encoding keeps two
 * different keys from sharing a string. Never split it back apart.
 */
export function quadKeyString(key: QuadKey): string {
  return JSON.stringify(key);
}

/** DEFAULT_SQLITE_MATCH_PAGE_SIZE is the default rows per paged read. */
export const DEFAULT_SQLITE_MATCH_PAGE_SIZE = 1000;

/** SqliteQuadPatternWhereClause is a built WHERE fragment with its args. */
export interface SqliteQuadPatternWhereClause {
  conditions: string[];
  args: (string | null)[];
}

/**
 * buildSqliteQuadPatternWhereClause binds each bound pattern position by its
 * term-equality key — the same equality the L1 store's match() uses, so SQL
 * reads and store reads always agree on term identity.
 */
export function buildSqliteQuadPatternWhereClause(
  pattern: SqliteQuadPattern,
): SqliteQuadPatternWhereClause {
  const conditions: string[] = [];
  const args: (string | null)[] = [];

  if (pattern.subject) {
    conditions.push("skey = ?");
    args.push(termKey(pattern.subject));
  }
  if (pattern.predicate) {
    conditions.push("pkey = ?");
    args.push(termKey(pattern.predicate));
  }
  if (pattern.object) {
    // With a subject alone, + keeps SQLite on the subject's few rows. It would
    // pick the object index instead, and an object can have most of the table.
    const bySubject = pattern.subject && !pattern.predicate && !pattern.graph;
    conditions.push(bySubject ? "+okey = ?" : "okey = ?");
    args.push(termKey(pattern.object));
  }
  if (pattern.graph) {
    conditions.push("gkey = ?");
    args.push(termKey(pattern.graph));
  }

  return { conditions, args };
}

/**
 * buildMatchQuadsQuery builds a keyset-paged SELECT over the quads table,
 * ordered by the composite primary key for stable paging. `withQuadId` adds
 * the `quad_id` column, which only provenance reads.
 */
export function buildMatchQuadsQuery(
  pattern: SqliteQuadPattern,
  pageOptions?: { afterKey?: QuadKey; limit?: number; withQuadId?: boolean },
): { sql: string; args: (string | null)[] } {
  const { conditions, args } = buildSqliteQuadPatternWhereClause(pattern);

  if (pageOptions?.afterKey) {
    conditions.push("(skey, pkey, okey, gkey) > (?, ?, ?, ?)");
    args.push(...pageOptions.afterKey);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  let limitClause = "";
  if (pageOptions?.limit != null) {
    limitClause = " LIMIT ?";
    args.push(String(Math.max(1, Math.floor(pageOptions.limit))));
  }

  return {
    sql: `SELECT skey, pkey, okey, gkey, payload${
      pageOptions?.withQuadId ? ", quad_id" : ""
    } FROM quads ${whereClause} ORDER BY skey, pkey, okey, gkey ASC${limitClause}`,
    args,
  };
}

/** buildCountQuadsQuery builds a COUNT(*) query for a quad pattern. */
export function buildCountQuadsQuery(pattern: SqliteQuadPattern): {
  sql: string;
  args: (string | null)[];
} {
  const { conditions, args } = buildSqliteQuadPatternWhereClause(pattern);
  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  return {
    sql: `SELECT COUNT(*) AS count FROM quads ${whereClause}`,
    args,
  };
}

/**
 * buildSelectExistingQuadKeys builds a row-value IN presence query over the
 * composite key, chunked by the caller so IN-clause widths stay bounded.
 */
export function buildSelectExistingQuadKeys(keys: QuadKey[]): {
  sql: string;
  args: string[];
} {
  const rowValues = keys.map(() => "(?, ?, ?, ?)").join(", ");
  const args: string[] = [];
  for (const key of keys) args.push(...key);
  return {
    sql: `SELECT skey, pkey, okey, gkey FROM quads WHERE (skey, pkey, okey, gkey) IN (${rowValues})`,
    args,
  };
}

/** buildDeleteQuadsByQuadKeys builds a row-value IN deletion over composite keys. */
export function buildDeleteQuadsByQuadKeys(keys: QuadKey[]): {
  sql: string;
  args: string[];
} {
  const rowValues = keys.map(() => "(?, ?, ?, ?)").join(", ");
  const args: string[] = [];
  for (const key of keys) args.push(...key);
  return {
    sql: `DELETE FROM quads WHERE (skey, pkey, okey, gkey) IN (${rowValues})`,
    args,
  };
}

/**
 * buildWipeAllGraphDataStatements clears search chunks (FTS rows via trigger,
 * plus vec rows when the vec0 table exists) and durable quads for a
 * replace-mode import.
 */
export function buildWipeAllGraphDataStatements(options?: {
  vectorSupported?: boolean;
  /** vectorTables are the vec0 tables to clear; `chunks_vec` when omitted. */
  vectorTables?: readonly string[];
}): Array<{ sql: string; args: [] }> {
  const vectorTables = options?.vectorSupported
    ? (options.vectorTables ?? ["chunks_vec"])
    : [];
  return [...vectorTables, "chunks", "quads"].map((table) => ({
    sql: `DELETE FROM ${table}`,
    args: [],
  }));
}
