import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { sha256Hex } from "@wazootech/sparql-engine/term";

const { blankNode, quad: createQuad } = DataFactory;

/**
 * labelDocumentBlankNodes gives the blank nodes of one parsed document labels
 * that no other document has. A label only means something inside its own
 * document, and the parser starts at `b1` for each one, so storing labels
 * unchanged joins unrelated nodes.
 *
 * A label is made from the document's text and the order its nodes first appear.
 * Importing the same text again therefore adds nothing, even from another
 * process, while any other text gets its own nodes.
 */
export function labelDocumentBlankNodes(
  quads: rdfjs.Quad[],
  text: string,
): rdfjs.Quad[] {
  const labels = new Map<string, rdfjs.BlankNode>();
  let prefix: string | undefined;

  function relabel<T extends rdfjs.Term>(term: T): T {
    if (term.termType === "Quad") {
      return relabelQuad(term as unknown as rdfjs.Quad) as unknown as T;
    }
    if (term.termType !== "BlankNode") return term;
    let node = labels.get(term.value);
    if (node === undefined) {
      // 128 bits of the digest. Only computed when there is a blank node.
      prefix ??= `d${sha256Hex(text).slice(0, 32)}n`;
      node = blankNode(prefix + labels.size) as rdfjs.BlankNode;
      labels.set(term.value, node);
    }
    return node as unknown as T;
  }

  function relabelQuad(quad: rdfjs.Quad): rdfjs.Quad {
    const subject = relabel(quad.subject);
    const object = relabel(quad.object);
    const graph = relabel(quad.graph);
    const unchanged =
      subject === quad.subject &&
      object === quad.object &&
      graph === quad.graph;
    if (unchanged) return quad;
    return createQuad(subject, quad.predicate, object, graph) as rdfjs.Quad;
  }

  return quads.map(relabelQuad);
}
