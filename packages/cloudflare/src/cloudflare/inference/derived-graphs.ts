import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";

const { namedNode, quad: createQuad } = DataFactory;

/**
 * DERIVED_GRAPHS are the two addresses of the graph for what only several graphs
 * together entail, the older one first. The reasoner writes one of them, its
 * `DERIVED_GRAPH`. A world can hold rows that another version wrote to the other.
 */
export const DERIVED_GRAPHS: readonly string[] = [
  "https://wazoo.dev/ns/reasoner#derived",
  "https://schema.wazoo.dev/DerivedGraph",
];

/**
 * atDerivedGraphs returns a quad of the derived graph at both addresses, and any
 * other quad alone.
 */
export function atDerivedGraphs(quad: rdfjs.Quad): rdfjs.Quad[] {
  if (!DERIVED_GRAPHS.includes(quad.graph.value)) return [quad];
  return DERIVED_GRAPHS.map((graph) =>
    graph === quad.graph.value
      ? quad
      : createQuad(quad.subject, quad.predicate, quad.object, namedNode(graph)),
  );
}
