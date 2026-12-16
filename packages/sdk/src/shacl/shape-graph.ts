import type * as rdfjs from "@rdfjs/types";
import { TripleIndex } from "./triple-index.ts";
import { RDF_FIRST, RDF_NIL, RDF_REST, SH } from "./vocabulary.ts";

/** ShapeGraph reads a shapes graph by SHACL term name. */
export class ShapeGraph {
  public readonly index: TripleIndex;

  public constructor(quads: Iterable<rdfjs.Quad>) {
    this.index = new TripleIndex(quads);
  }

  /** values returns the objects of a node's `sh:` property. */
  public values(node: rdfjs.Term, name: string): rdfjs.Term[] {
    return this.objects(node, SH + name);
  }

  /** objects returns the objects of any property, named by IRI. */
  public objects(node: rdfjs.Term, predicate: string): rdfjs.Term[] {
    return this.index
      .find(node)
      .filter((quad) => quad.predicate.value === predicate)
      .map((quad) => quad.object);
  }

  /** isTrue says whether a node's boolean `sh:` property is set to `true`. */
  public isTrue(node: rdfjs.Term, name: string): boolean {
    return this.values(node, name).some((value) => value.value === "true");
  }

  /** isDefined says whether the graph says anything about a node. */
  public isDefined(node: rdfjs.Term): boolean {
    return this.index.find(node).length > 0;
  }

  /** list returns an RDF list's members, or undefined when it isn't a proper list. */
  public list(head: rdfjs.Term): rdfjs.Term[] | undefined {
    const members: rdfjs.Term[] = [];
    const seen = new Set<string>();
    let cell = head;
    while (cell.value !== RDF_NIL) {
      const first = this.objects(cell, RDF_FIRST);
      const rest = this.objects(cell, RDF_REST);
      if (first.length !== 1 || rest.length !== 1) return undefined;
      if (seen.has(cell.value)) return undefined;
      seen.add(cell.value);
      members.push(first[0]!);
      cell = rest[0]!;
    }
    return members;
  }
}
