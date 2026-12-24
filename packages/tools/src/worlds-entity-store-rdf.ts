import type { SparqlBinding } from "@wazootech/worlds-sdk/sparql-engine";
import type { StoredEntity } from "./entity-types.ts";
import {
  CANONICAL_ENTITY,
  type Field,
  PREDICATES,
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
    if (CANONICAL_ENTITY.includes(object.value)) return [];
    return {
      entity: entity.value,
      predicate: predicate.value,
      value: object.value,
      language: object.type === "literal" ? object["xml:lang"] : undefined,
    };
  });
}

/** The values the store keeps for an entity, by field. */
export function valuesFromEntity(
  entity: StoredEntity,
): Record<Field, string[]> {
  const urns = [...entity.aliases].filter(([, urn]) => urn);
  const json = (value: unknown) => (value ? [JSON.stringify(value)] : []);
  return {
    class: entity.classIri ? [entity.classIri] : [],
    name: [entity.name],
    alias: [...entity.aliases.keys()],
    aliasUrn: [...new Set(urns.map(([, urn]) => urn))],
    aliasUrnsJson: json(urns.length > 0 ? urns : undefined),
    session: [...entity.sessions],
    embedding: json(entity.embedding),
    metadata: json(entity.metadata),
  };
}

/**
 * The facts of one field, the preferred one first. The store writes text without
 * a language, so that comes before a translation that something else added, and
 * then the order of PREDICATES decides. The query has sorted the rest.
 */
export function factsOf(field: Field, facts: Fact[]): Fact[] {
  const predicates = PREDICATES[field];
  const rank = (fact: Fact) =>
    (fact.language ? predicates.length : 0) +
    predicates.indexOf(fact.predicate);
  const found = facts
    .filter((fact) => predicates.includes(fact.predicate))
    .sort((a, b) => rank(a) - rank(b));
  if (field !== "aliasUrn") return found;
  const own = new Set(aliasUrnPairs(facts).map(([, urn]) => urn));
  return found.filter(
    ({ predicate, value }) =>
      !SHARED_PREDICATES.includes(predicate) || own.has(value),
  );
}

/** The [alias, URN] pairs of an entity, the preferred ones first. */
function aliasUrnPairs(facts: Fact[]): [string, string][] {
  return jsonOf("aliasUrnsJson", facts).flat() as [string, string][];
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
  const urns = new Map(aliasUrnPairs(facts).reverse());
  // Versions up to 0.2.2 didn't store which URN belongs to which alias.
  if (urns.size === 0 && aliases.length === 1) {
    urns.set(aliases[0], values("aliasUrn")[0] ?? "");
  }
  return {
    id,
    name,
    classIri: values("class")[0],
    embedding: jsonOf("embedding", facts)[0],
    aliases: new Map(aliases.map((alias) => [alias, urns.get(alias) ?? ""])),
    sessions: new Set(values("session")),
    metadata: jsonOf("metadata", facts)[0],
  };
}
