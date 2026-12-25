import type { SparqlBinding } from "@wazootech/worlds-sdk/sparql-engine";
import type { StoredEntity } from "./entity-types.ts";
import {
  CANONICAL_ENTITY,
  type Field,
  PREDICATES,
  sameSchemaOrg,
  SHARED_PREDICATES,
} from "./worlds-entity-store-terms.ts";

/** One stored value of one entity. */
export interface Fact {
  entity: string;
  predicate: string;
  value: string;
  language?: string;
}

/**
 * Quotes a string for Turtle. It separates the backslash of a literal `\u` from
 * its `u`, because @wazootech/sparql-engine before 0.5.12 reads the text
 * `\\u0022` as an escaped quote, and the client decides which version runs.
 */
export function literal(value: string): string {
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("\\u", "\\\\u0075")
    .replaceAll("\\U", "\\\\u0055")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r");
  return `"${escaped}"`;
}

/** Writes an absolute IRI for Turtle and SPARQL, or throws if it isn't one. */
export function safeIri(value: string): string {
  if (!/^[a-z][a-z0-9+.-]*:[^\s\p{Cc}<>"{}|^`\\]*$/iu.test(value)) {
    throw new Error(`Invalid RDF IRI: ${value}`);
  }
  return `<${value}>`;
}

/** Reads `?entity ?predicate ?object` rows. Blank nodes have no lasting ID. */
export function factsFromRows(rows: SparqlBinding[]): Fact[] {
  return rows.flatMap((row) => {
    const { entity, predicate, object } = row;
    if (entity.type !== "uri" || predicate.type !== "uri") return [];
    if (object.type !== "uri" && object.type !== "literal") return [];
    return {
      entity: entity.value,
      predicate: predicate.value,
      value: object.value,
      language: object.type === "literal" ? object["xml:lang"] : undefined,
    };
  });
}

/**
 * The facts of one field, the preferred one first. The store writes text without
 * a language, so that comes before a translation that something else added. Then
 * the new terms win if the entity has the new type, which the first write in the
 * new terms adds, and otherwise the old ones. The query has sorted the rest.
 */
export function factsOf(field: Field, facts: Fact[]): Fact[] {
  const predicates = PREDICATES[field];
  const isNew = facts.some(({ value }) => value === CANONICAL_ENTITY[0]);
  const rank = ({ language, predicate }: Fact) => {
    const index = predicates.indexOf(predicate);
    return (language ? 10 : 0) + (isNew ? index : -index);
  };
  const found = facts
    .filter((fact) => predicates.includes(fact.predicate))
    .sort((a, b) => rank(a) - rank(b));
  if (field !== "aliasUrn") return found;
  const own = new Set(pairsOf(facts).map(([, urn]) => urn));
  return found.filter(
    ({ predicate, value }) =>
      !SHARED_PREDICATES.includes(predicate) || own.has(value),
  );
}

/** An alias and its URN, as aliasUrnsJson stores them. */
export type AliasUrn = [alias: string | null, urn: string];

/** The [alias, URN] pairs of an entity, the preferred ones first. */
function pairsOf(facts: Fact[]): AliasUrn[] {
  return jsonOf("aliasUrnsJson", facts).flat() as AliasUrn[];
}

/** The URNs of an entity that no alias is known for. */
export function unpairedUrns(facts: Fact[]): string[] {
  const pairs = pairsOf(facts).filter(([alias]) => alias !== null);
  const paired = new Set(pairs.map(([, urn]) => urn));
  const urns = factsOf("aliasUrn", facts).map(({ value }) => value);
  return [...new Set(urns)].filter((urn) => !paired.has(urn));
}

/**
 * The first class of an entity. The order is that of older versions, which wrote
 * schema.org with http, so an entity with other classes keeps the one it had.
 */
function classOf(facts: Fact[]): string | undefined {
  const [first] = factsOf("class", facts)
    .filter(({ value }) => !CANONICAL_ENTITY.includes(value))
    .map(({ value }) => value.replace(/^https:(?=\/\/schema\.org\/)/, "http:"))
    .sort();
  return first && sameSchemaOrg(first);
}

function jsonOf(field: Field, facts: Fact[]) {
  return factsOf(field, facts).map(({ entity, value }) => {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`Invalid persisted identity metadata for ${entity}`);
    }
  });
}

/** The entity that these facts describe, or undefined if it has no name. */
export function entityFromFacts(
  id: string,
  facts: Fact[],
): StoredEntity | undefined {
  const values = (field: Field) =>
    factsOf(field, facts).map((fact) => fact.value);
  const [name] = values("name");
  if (name === undefined) return undefined;
  const aliases = values("alias");
  // A Map keeps the last value of a key, and the preferred pair is the first.
  const urns = new Map(pairsOf(facts).reverse());
  // Versions up to 0.2.2 didn't store which URN belongs to which alias.
  if (urns.size === 0 && aliases.length === 1) {
    urns.set(aliases[0], values("aliasUrn")[0] ?? "");
  }
  return {
    id,
    name,
    classIri: classOf(facts),
    embedding: jsonOf("embedding", facts)[0],
    aliases: new Map(aliases.map((alias) => [alias, urns.get(alias) ?? ""])),
    sessions: new Set(values("session")),
    metadata: jsonOf("metadata", facts)[0],
  };
}
