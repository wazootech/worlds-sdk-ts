import { DataFactory } from "@wazootech/sparql-engine";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";

const { literal, namedNode, quad: createQuad, defaultGraph } = DataFactory;

/** BuildSearchResultIdOptions supplies the fields used to derive a stable search result id. */
export interface BuildSearchResultIdOptions {
  /** subject is the subject IRI of the matched fact. */
  subject: string;
  /** predicate is the predicate IRI of the matched fact. */
  predicate: string;
  /** graph is the graph IRI, or empty for the default graph. */
  graph: string;
  /** text is the literal value returned as SearchResult.text. */
  text: string;
}

/**
 * buildSearchResultId computes a stable id from the discovery-facing literal
 * text (mirror of the libsql and @wazootech/worlds-sdk/rdfjs implementations, so
 * identical worlds produce identical search result ids across backends).
 */
export async function buildSearchResultId(
  options: BuildSearchResultIdOptions,
): Promise<string> {
  const searchQuad = createQuad(
    namedNode(options.subject),
    namedNode(options.predicate),
    literal(options.text),
    options.graph ? namedNode(options.graph) : defaultGraph(),
  );

  return await hashQuad(searchQuad);
}
