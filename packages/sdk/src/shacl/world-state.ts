import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { TripleIndex, termKey } from "./triple-index.ts";
import type { LoadedFacts } from "./loaded-facts.ts";
import type { ShapeTarget } from "./shape-target.ts";
import { RDF_TYPE, RDFS_SUBCLASS_OF } from "./vocabulary.ts";

/**
 * WorldState is the part of a world that a check has loaded, either as it was
 * before the write or as it would be after. Asking for facts that aren't loaded
 * returns nothing and notes them in {@link LoadedFacts}, so the caller can load
 * them and ask again.
 */
export class WorldState implements rdfjs.DatasetCore {
  private readonly facts = new TripleIndex();

  public constructor(private readonly loaded: LoadedFacts) {}

  public get size(): number {
    return this.facts.size;
  }

  public add(quad: rdfjs.Quad): this {
    this.facts.add(quad);
    return this;
  }

  public delete(): this {
    throw new Error("A check never removes facts from a state.");
  }

  public has(quad: rdfjs.Quad): boolean {
    return this.match(quad.subject, quad.predicate, quad.object).size > 0;
  }

  public match(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): TripleIndex {
    return new TripleIndex(this.find(subject, predicate, object));
  }

  /** outgoing returns the objects of a node's property. */
  public outgoing(node: rdfjs.Term, predicate: string): rdfjs.Term[] {
    this.loaded.needOutgoing(node);
    return this.facts
      .find(node, DataFactory.namedNode(predicate))
      .map((quad) => quad.object);
  }

  /** incoming returns the nodes whose property has this node as a value. */
  public incoming(node: rdfjs.Term, predicate: string): rdfjs.Term[] {
    this.loaded.needIncoming(node, predicate);
    return this.facts
      .find(null, DataFactory.namedNode(predicate), node)
      .map((quad) => quad.subject);
  }

  /** isInstance says whether a node has a class, or a subclass of it at any depth. */
  public isInstance(node: rdfjs.Term, classTerm: rdfjs.Term): boolean {
    const types = this.outgoing(node, RDF_TYPE).map(termKey);
    if (types.length === 0) return false;
    const classes = this.subclasses(classTerm);
    return types.some((type) => classes.has(type));
  }

  /** isTarget says whether a shape applies to a node by itself. */
  public isTarget(node: rdfjs.Term, target: ShapeTarget): boolean {
    return (
      target.nodes.has(termKey(node)) ||
      target.classes.some((classTerm) => this.isInstance(node, classTerm)) ||
      target.subjectsOf.some((name) => this.outgoing(node, name).length > 0) ||
      target.objectsOf.some((name) => this.incoming(node, name).length > 0)
    );
  }

  public [Symbol.iterator](): Iterator<rdfjs.Quad> {
    throw new Error("A check reads only the facts it needs.");
  }

  private find(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): rdfjs.Quad[] {
    if (subject) this.loaded.needOutgoing(subject);
    else if (predicate && object) {
      this.loaded.needIncoming(object, predicate.value);
    } else {
      throw new Error("A check can't look through a whole world.");
    }
    return this.facts.find(subject, predicate, object);
  }

  /** subclasses walks down the class tree; classes that contain each other end the walk. */
  private subclasses(classTerm: rdfjs.Term): Set<string> {
    const found = new Set([termKey(classTerm)]);
    const pending = [classTerm];
    for (const parent of pending) {
      for (const child of this.incoming(parent, RDFS_SUBCLASS_OF)) {
        if (found.has(termKey(child))) continue;
        found.add(termKey(child));
        pending.push(child);
      }
    }
    return found;
  }
}
