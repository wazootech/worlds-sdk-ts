import type { StoredEntity } from "../src/mod.ts";

export const ID = "urn:entity:1";
export const OLD = "https://wazoo.dev/identity#";
export const NEW = "https://schema.wazoo.dev/";
export const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const ALT_LABEL = "http://www.w3.org/2004/02/skos/core#altLabel";
const PAIRS = `[["melanie","urn:person:s1/melanie"],["mel","urn:person:s2/mel"]]`;

export const melanie: StoredEntity = {
  id: ID,
  name: "Melanie",
  classIri: "https://schema.org/Person",
  embedding: [0.5, -1],
  aliases: new Map([
    ["melanie", "urn:person:s1/melanie"],
    ["mel", "urn:person:s2/mel"],
  ]),
  sessions: new Set(["s1", "s2"]),
  metadata: { source: "chat" },
};

export type Row = [predicate: string, value: string];

/** What versions before the new terms stored for `melanie`. */
export const oldRows: Row[] = [
  [RDF_TYPE, `${OLD}CanonicalEntity`],
  [RDF_TYPE, "http://schema.org/Person"],
  ["http://schema.org/name", "Melanie"],
  [ALT_LABEL, "mel"],
  [ALT_LABEL, "melanie"],
  [`${OLD}aliasUrn`, "urn:person:s1/melanie"],
  [`${OLD}aliasUrn`, "urn:person:s2/mel"],
  [`${OLD}aliasUrnsJson`, PAIRS],
  [`${OLD}observedIn`, "s1"],
  [`${OLD}observedIn`, "s2"],
  [`${OLD}embeddingJson`, "[0.5,-1]"],
  [`${OLD}metadataJson`, `{"source":"chat"}`],
];

/** The same facts in the terms of https://schema.wazoo.dev/. */
export const newRows: Row[] = [
  [RDF_TYPE, `${NEW}CanonicalEntity`],
  [RDF_TYPE, "https://schema.org/Person"],
  ["https://schema.org/name", "Melanie"],
  [ALT_LABEL, "mel"],
  [ALT_LABEL, "melanie"],
  ["https://schema.org/identifier", "urn:person:s1/melanie"],
  ["https://schema.org/identifier", "urn:person:s2/mel"],
  [`${NEW}aliasUrnsJson`, PAIRS],
  [`${NEW}observedIn`, "s1"],
  [`${NEW}observedIn`, "s2"],
  [`${NEW}embeddingJson`, "[0.5,-1]"],
  [`${NEW}metadata`, `{"source":"chat"}`],
];

const isUrn = ([predicate]: Row) =>
  /type$|aliasUrn$|identifier$/.test(predicate);
export const turtle = (rows: Row[], id = ID) =>
  rows
    .map((row) => {
      const value = isUrn(row) ? `<${row[1]}>` : JSON.stringify(row[1]);
      return `<${id}> <${row[0]}> ${value} .\n`;
    })
    .join("");

export const sorted = (rows: Row[]) => rows.map((row) => row.join(" ")).sort();

const half = (rows: Row[], rest: number) =>
  rows.filter((_, index) => index % 2 === rest);

/** The ways in which a world can hold `melanie`. */
export const forms: Record<string, Row[]> = {
  "old terms": oldRows,
  "new terms": newRows,
  "both terms": [...oldRows, ...newRows],
  "some facts in each": [...half(oldRows, 0), ...half(newRows, 1)],
};
