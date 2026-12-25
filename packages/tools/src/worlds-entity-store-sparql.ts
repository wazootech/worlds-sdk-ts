import type { SparqlResponse } from "@wazootech/worlds-sdk/sparql-engine";
import { type Fact, literal, safeIri } from "./worlds-entity-store-rdf.ts";
import {
  CANONICAL_ENTITY,
  PREDICATES,
  SHARED_PREDICATES,
} from "./worlds-entity-store-terms.ts";

/**
 * Rows in one read. The hosted API cuts a result off at 1,000 rows without
 * saying so, so a page has to be smaller than that.
 */
export const PAGE_SIZE = 500;

/** Facts in one deleteQuery, which keeps it well below 20,000 characters. */
export const DELETE_SIZE = 100;

/**
 * Selects one page of the facts of one entity, or of all canonical entities. The
 * engine finds facts by index only for terms that a pattern names itself. With
 * VALUES for the ID, it would read the whole world to get one entity, and with
 * VALUES for the types, every type in the world. An entity can have both types,
 * and DISTINCT returns its facts once.
 */
export function selectQuery(offset: number, id?: string): string {
  const subject = id === undefined ? "?entity" : safeIri(id);
  const types = CANONICAL_ENTITY.map((type) => {
    return `{ ${subject} a ${safeIri(type)} }`;
  });
  return `SELECT DISTINCT ?entity ?predicate ?object WHERE {
    ${types.join(" UNION ")}
    VALUES ?predicate { ${iris(Object.values(PREDICATES).flat())} }
    ${subject} ?predicate ?object .
    ${id === undefined ? "" : `BIND(${subject} AS ?entity)`}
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

/**
 * Deletes every fact of one entity that the store reads, its type among them. Of
 * the shared predicates, it deletes only the values that end a pair in the
 * stored [alias, URN] JSON. An IRI has no character that JSON escapes.
 */
export function deleteEntityQuery(id: string): string {
  const subject = safeIri(id);
  const own = Object.values(PREDICATES)
    .flat()
    .filter((predicate) => !SHARED_PREDICATES.includes(predicate));
  return `DELETE { ${subject} ?predicate ?object } WHERE {
    {
      VALUES ?predicate { ${iris(own)} }
      ${subject} ?predicate ?object .
    } UNION {
      VALUES ?predicate { ${iris(SHARED_PREDICATES)} }
      ${subject} ?predicate ?object .
      VALUES ?pairs { ${iris(PREDICATES.aliasUrnsJson)} }
      ${subject} ?pairs ?json .
      FILTER(CONTAINS(STR(?json), CONCAT('"', STR(?object), '"]')))
    }
  }`;
}

function iris(values: string[]): string {
  return values.map(safeIri).join(" ");
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
