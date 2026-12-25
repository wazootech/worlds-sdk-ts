const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const SCHEMA = "https://schema.org/";
const SCHEMA_HTTP = "http://schema.org/";
const WAZOO = "https://schema.wazoo.dev/";
const IDENTITY = "https://wazoo.dev/identity#";

// Stored worlds can hold the older terms, the ones that replace them, or both.
// In every list below, the store writes only the first term and reads them all.
// Stop reading the others once no stored data has them:
// https://github.com/wazootech/worlds-sdk-ts/issues/484

/** The types that mark an entity of this store. */
export const CANONICAL_ENTITY = [
  `${WAZOO}CanonicalEntity`,
  `${IDENTITY}CanonicalEntity`,
];

/** The predicates of each field. The store leaves all others alone. */
export const PREDICATES = {
  class: [`${RDF}type`],
  name: [`${SCHEMA}name`, `${SCHEMA_HTTP}name`],
  alias: [`${SKOS}altLabel`],
  aliasUrn: [
    `${SCHEMA}identifier`,
    `${SCHEMA_HTTP}identifier`,
    `${IDENTITY}aliasUrn`,
  ],
  /**
   * Which URN belongs to which alias, as JSON [alias, URN] pairs. The alias is
   * null for a URN of version 0.2.2 or older, which didn't store its alias.
   */
  aliasUrnsJson: [`${WAZOO}aliasUrnsJson`, `${IDENTITY}aliasUrnsJson`],
  session: [`${WAZOO}observedIn`, `${IDENTITY}observedIn`],
  embedding: [`${WAZOO}embeddingJson`, `${IDENTITY}embeddingJson`],
  metadata: [`${WAZOO}metadata`, `${IDENTITY}metadataJson`],
};

export type Field = keyof typeof PREDICATES;

/**
 * General terms, which anyone can use to give an entity an ID of their own. A
 * value is the store's only if the entity's aliasUrnsJson lists it too.
 */
export const SHARED_PREDICATES = [
  `${SCHEMA}identifier`,
  `${SCHEMA_HTTP}identifier`,
];

/** One spelling for schema.org IRIs, which mean the same with http and https. */
export function sameSchemaOrg(iri: string): string {
  return iri.startsWith(SCHEMA_HTTP)
    ? SCHEMA + iri.slice(SCHEMA_HTTP.length)
    : iri;
}
