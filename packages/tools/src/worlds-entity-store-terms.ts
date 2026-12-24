const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const SCHEMA = "https://schema.org/";
const SCHEMA_HTTP = "http://schema.org/";
const WAZOO = "https://schema.wazoo.dev/";
const IDENTITY = "https://wazoo.dev/identity#";

// Stored worlds can hold the older terms, the ones that replace them, or both.
// In every list below, the store writes the first term and reads them all. If
// two terms disagree about a field with one value, the earlier term wins.
// https://github.com/wazootech/worlds-sdk-ts/issues/484 moves the writes.

/** The types that mark an entity of this store. */
export const CANONICAL_ENTITY = [
  `${IDENTITY}CanonicalEntity`,
  `${WAZOO}CanonicalEntity`,
];

/** The predicates of each field. The store leaves all others alone. */
export const PREDICATES = {
  class: [`${RDF}type`],
  name: [`${SCHEMA_HTTP}name`, `${SCHEMA}name`],
  alias: [`${SKOS}altLabel`],
  aliasUrn: [
    `${IDENTITY}aliasUrn`,
    `${SCHEMA}identifier`,
    `${SCHEMA_HTTP}identifier`,
  ],
  /** Which URN belongs to which alias, as JSON [alias, URN] pairs. */
  aliasUrnsJson: [`${IDENTITY}aliasUrnsJson`, `${WAZOO}aliasUrnsJson`],
  session: [`${IDENTITY}observedIn`, `${WAZOO}observedIn`],
  embedding: [`${IDENTITY}embeddingJson`, `${WAZOO}embeddingJson`],
  metadata: [`${IDENTITY}metadataJson`, `${WAZOO}metadata`],
};

export type Field = keyof typeof PREDICATES;

/**
 * General terms, which anyone can use to give an entity an ID of their own. A
 * value is the store's only if the entity's aliasUrnsJson lists it too. Versions
 * up to 0.2.2 wrote no aliasUrnsJson, so converting their data has to add it.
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
