import type { SparqlResponse } from "@wazootech/worlds-sdk/sparql-engine";
import {
  CANONICAL_ENTITY,
  type Fact,
  literal,
  PREDICATES,
  safeIri,
} from "./worlds-entity-store-rdf.ts";

/**
 * Rows in one read. The hosted API cuts a result off at 1,000 rows without
 * saying so, so a page has to be smaller than that.
 */
export const PAGE_SIZE = 500;

/** Selects one page of the facts of one entity, or of all canonical entities. */
export function selectQuery(offset: number, id?: string): string {
  const predicates = Object.values(PREDICATES).map(safeIri).join(" ");
  return `SELECT ?entity ?predicate ?object WHERE {
    ${id === undefined ? "" : `VALUES ?entity { ${safeIri(id)} }`}
    ?entity a ${safeIri(CANONICAL_ENTITY)} .
    VALUES ?predicate { ${predicates} }
    ?entity ?predicate ?object .
  } ORDER BY ?entity ?predicate ?object LIMIT ${PAGE_SIZE} OFFSET ${offset}`;
}

/** The result rows of selectQuery. */
export function selectedRows(response: SparqlResponse) {
  // Reading this as "no entities" would give every name a second ID.
  if (response.kind !== "select") {
    throw new Error(`Expected SELECT results, but got "${response.kind}"`);
  }
  return response.data.results.bindings;
}

/**
 * Deletes these facts of one entity. It names each value by its hash, because
 * the hosted API limits a query to 20,000 characters and an embedding can be
 * longer. That also keeps stored text out of the query.
 */
export async function deleteQuery(id: string, facts: Fact[]): Promise<string> {
  const values = await Promise.all(
    facts.map(async ({ predicate, value }) => {
      return `(${safeIri(predicate)} ${literal(await sha256(value))})`;
    }),
  );
  return `DELETE { ${safeIri(id)} ?predicate ?object } WHERE {
    VALUES (?predicate ?hash) { ${values.join(" ")} }
    ${safeIri(id)} ?predicate ?object .
    FILTER(SHA256(STR(?object)) = ?hash)
  }`;
}

/** Deletes every fact of one entity that the store reads, its type among them. */
export function deleteEntityQuery(id: string): string {
  const predicates = Object.values(PREDICATES).map(safeIri).join(" ");
  return `DELETE { ${safeIri(id)} ?predicate ?object } WHERE {
    VALUES ?predicate { ${predicates} }
    ${safeIri(id)} ?predicate ?object .
  }`;
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
