import type { SparqlBinding } from "@wazootech/worlds-sdk/sparql-engine";
import type { StoredEntity } from "./entity-types.ts";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const SCHEMA = "http://schema.org/";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const IDENTITY = "https://wazoo.dev/identity#";

export const CANONICAL_ENTITY = `${IDENTITY}CanonicalEntity`;

/** The predicates the store reads and writes. It leaves all others alone. */
export const PREDICATES = {
  class: `${RDF}type`,
  name: `${SCHEMA}name`,
  alias: `${SKOS}altLabel`,
  aliasUrn: `${IDENTITY}aliasUrn`,
  /** Which URN belongs to which alias, as JSON [alias, URN] pairs. */
  aliasUrnsJson: `${IDENTITY}aliasUrnsJson`,
  session: `${IDENTITY}observedIn`,
  embedding: `${IDENTITY}embeddingJson`,
  metadata: `${IDENTITY}metadataJson`,
};

export type Field = keyof typeof PREDICATES;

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
    if (object.value === CANONICAL_ENTITY) return [];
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

/** The entity that these facts describe, or undefined if it has no name. */
export function entityFromFacts(
  id: string,
  facts: Fact[],
): StoredEntity | undefined {
  // The store writes text without a language, so that comes before a translation
  // that something else added. The query has sorted the rest.
  const sorted = [...facts].sort(
    (a, b) => Number(Boolean(a.language)) - Number(Boolean(b.language)),
  );
  const values = (field: Field) =>
    sorted
      .filter((fact) => fact.predicate === PREDICATES[field])
      .map((fact) => fact.value);
  const json = (field: Field) => {
    try {
      return values(field).map((value) => JSON.parse(value));
    } catch {
      throw new Error(`Invalid persisted identity metadata for ${id}`);
    }
  };
  const [name] = values("name");
  if (name === undefined) return undefined;
  const aliases = values("alias");
  const urns = new Map<string, string>(json("aliasUrnsJson").flat());
  // Versions up to 0.2.2 didn't store which URN belongs to which alias.
  if (urns.size === 0 && aliases.length === 1) {
    urns.set(aliases[0], values("aliasUrn")[0] ?? "");
  }
  return {
    id,
    name,
    classIri: values("class")[0],
    embedding: json("embedding")[0],
    aliases: new Map(aliases.map((alias) => [alias, urns.get(alias) ?? ""])),
    sessions: new Set(values("session")),
    metadata: json("metadata")[0],
  };
}
