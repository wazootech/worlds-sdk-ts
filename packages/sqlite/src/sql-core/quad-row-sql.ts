import type * as rdfjs from "@rdfjs/types";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";

const rdfLangStringIri =
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";

const xsdStringIri = "http://www.w3.org/2001/XMLSchema#string";

/** QuadRowPattern is a quad pattern; a null position matches any term. */
export interface QuadRowPattern {
  subject: rdfjs.Term | null;
  predicate: rdfjs.Term | null;
  object: rdfjs.Term | null;
  graph: rdfjs.Term | null;
}

/**
 * QuadRowColumns names the columns that differ between the column-per-position
 * `quads` tables of libsql and D1. The rest (`s`, `s_type`, `p`, `o`, `o_type`,
 * `o_datatype`, `o_lang`, `g`, `g_type`) are the same in both.
 */
export interface QuadRowColumns {
  /** id is the content-hash id column: libsql `id`, D1 `quad_id`. */
  id: string;

  /** direction is the object's base-direction column: libsql `o_dir`, D1 `o_direction`. */
  direction: string;

  /** select is the column list a match reads. It must expose the id as `id`. */
  select: string;
}

/** QuadRowWhere is SQL conditions on the quads table and their bind args. */
export interface QuadRowWhere {
  /** conditions are the SQL conditions, joined with AND. */
  conditions: string[];

  /** args are the bind values of the conditions, in order. */
  args: (string | null)[];
}

/** QuadRowQuery is a statement over the quads table and its bind args. */
export interface QuadRowQuery {
  sql: string;
  args: (string | null)[];
}

/** QuadRowPage says which page of a match to read. */
export interface QuadRowPage {
  /** afterQuadId is the last id of the page before. */
  afterQuadId?: string;

  /** limit is the most rows in the page. */
  limit?: number;
}

/**
 * buildQuadRowPatternWhere turns a quad pattern into conditions on the quads
 * table columns. A language-tagged literal matches only its own direction, so
 * "x"@ar and "x"@ar--rtl are different literals.
 */
export function buildQuadRowPatternWhere(
  pattern: QuadRowPattern,
  columns: Pick<QuadRowColumns, "direction">,
): QuadRowWhere {
  const where: QuadRowWhere = { conditions: [], args: [] };
  appendTerm(where, "s", pattern.subject, columns.direction);
  appendTerm(where, "o", pattern.object, columns.direction);
  if (pattern.predicate) {
    where.conditions.push("p = ?");
    where.args.push(pattern.predicate.value);
  }
  appendTerm(where, "g", pattern.graph, columns.direction);
  return where;
}

/**
 * buildQuadRowMatchQuery reads the rows matching a pattern in id order, one
 * page at a time. `scope` adds conditions after the pattern's, such as D1's
 * `world_id = ?`.
 */
export function buildQuadRowMatchQuery(
  pattern: QuadRowPattern,
  columns: QuadRowColumns,
  page: QuadRowPage = {},
  scope?: QuadRowWhere,
): QuadRowQuery {
  const where = scoped(buildQuadRowPatternWhere(pattern, columns), scope);
  if (page.afterQuadId) {
    where.conditions.push(`${columns.id} > ?`);
    where.args.push(page.afterQuadId);
  }
  const limit = page.limit == null ? "" : " LIMIT ?";
  if (page.limit != null) {
    where.args.push(String(Math.max(1, Math.floor(page.limit))));
  }
  return {
    sql: `SELECT ${columns.select} FROM quads ${whereSql(where)}ORDER BY ${columns.id} ASC${limit}`,
    args: where.args,
  };
}

/** buildQuadRowCountQuery counts the rows matching a pattern, within `scope`. */
export function buildQuadRowCountQuery(
  pattern: QuadRowPattern,
  columns: Pick<QuadRowColumns, "direction">,
  scope?: QuadRowWhere,
): QuadRowQuery {
  const where = scoped(buildQuadRowPatternWhere(pattern, columns), scope);
  return {
    sql: `SELECT COUNT(*) AS count FROM quads ${whereSql(where)}`.trimEnd(),
    args: where.args,
  };
}

function scoped(where: QuadRowWhere, scope?: QuadRowWhere): QuadRowWhere {
  if (!scope) return where;
  return {
    conditions: [...where.conditions, ...scope.conditions],
    args: [...where.args, ...scope.args],
  };
}

function whereSql(where: QuadRowWhere): string {
  return where.conditions.length > 0
    ? `WHERE ${where.conditions.join(" AND ")} `
    : "";
}

function appendTerm(
  where: QuadRowWhere,
  column: string,
  term: rdfjs.Term | null,
  directionColumn: string,
): void {
  if (!term) return;
  // fromRdfjsTerm writes a triple term as its JSON text, the rest as value.
  where.conditions.push(`${column} = ?`, `${column}_type = ?`);
  where.args.push(fromRdfjsTerm(term).value, term.termType);
  if (term.termType === "Literal") {
    appendLiteral(where, term as rdfjs.Literal, directionColumn);
  }
}

function appendLiteral(
  where: QuadRowWhere,
  literal: rdfjs.Literal,
  directionColumn: string,
): void {
  if (literal.language) {
    where.conditions.push("o_lang = ?");
    where.args.push(literal.language);
    // `IS` also matches NULL, the stored direction of "x"@ar.
    where.conditions.push(`${directionColumn} IS ?`);
    where.args.push(literal.direction || null);
  }
  const datatype = literal.datatype?.value;
  if (!datatype) return;
  if (datatype === xsdStringIri || datatype === rdfLangStringIri) {
    where.conditions.push(
      `(o_datatype IS NULL OR o_datatype = '' OR o_datatype = '${datatype}')`,
    );
  } else {
    where.conditions.push("o_datatype = ?");
    where.args.push(datatype);
  }
}
