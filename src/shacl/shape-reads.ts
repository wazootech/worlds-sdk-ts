import type * as rdfjs from "@rdfjs/types";
import type { ShapeGraph } from "./shape-graph.ts";
import { expandPath, type PathStep } from "./shape-path.ts";
import { termKey } from "./triple-index.ts";
import {
  COMPARED_PROPERTIES,
  RDF_TYPE,
  SHAPE_LINKS,
  SHAPE_LISTS,
} from "./vocabulary.ts";

/**
 * ShapeRead is one kind of fact that checking a shape looks at. Following `via`
 * from the focus node leads to a node, and the fact is one of that node's.
 */
export interface ShapeRead {
  via: PathStep[];

  /** predicate is the property read; undefined means every property (`sh:closed`). */
  predicate?: string;

  /** inverse reads the facts that point at the node instead of the node's own. */
  inverse: boolean;
}

/** MAX_READS is how many kinds of fact one shape may depend on. */
const MAX_READS = 1_000;

/** UnsupportedShapeError says why a shape can't be checked on every write. */
export class UnsupportedShapeError extends Error {}

/**
 * collectReads works out every kind of fact a shape depends on, through the
 * shapes it refers to. Following them backwards from a changed fact finds the
 * nodes to check again, so a missing read here would let a bad write through.
 */
export function collectReads(
  shapes: ShapeGraph,
  root: rdfjs.Term,
): ShapeRead[] {
  const reads = new Map<string, ShapeRead>();
  let visits = 0;

  function add(via: PathStep[], predicate?: string, inverse = false): void {
    reads.set(JSON.stringify([via, predicate, inverse]), {
      via,
      predicate,
      inverse,
    });
  }

  function addCompared(shape: rdfjs.Term, via: PathStep[]): void {
    for (const name of COMPARED_PROPERTIES) {
      for (const other of shapes.values(shape, name)) add(via, other.value);
    }
  }

  function visit(shape: rdfjs.Term, via: PathStep[], open: string[]): void {
    const key = termKey(shape);
    if (open.includes(key)) {
      throw new UnsupportedShapeError("A shape refers to itself.");
    }
    if (++visits > MAX_READS || reads.size > MAX_READS) {
      throw new UnsupportedShapeError("A shape is too complex.");
    }
    const [path] = shapes.values(shape, "path");
    const routes = path ? expandPath(path, shapes) : [[]];
    for (const steps of routes) {
      steps.forEach((step, index) =>
        add([...via, ...steps.slice(0, index)], step.predicate, step.inverse),
      );
    }
    addCompared(shape, via);
    const children = childShapes(shapes, shape);
    for (const steps of routes) {
      const values = [...via, ...steps];
      if (shapes.values(shape, "class").length > 0) add(values, RDF_TYPE);
      if (shapes.isTrue(shape, "closed")) add(values);
      for (const child of children) visit(child, values, [...open, key]);
      // The validator compares these with the focus node, not the value node.
      for (const head of path ? shapes.values(shape, "and") : []) {
        for (const child of shapes.list(head) ?? []) addCompared(child, via);
      }
    }
  }

  visit(root, [], []);
  return [...reads.values()];
}

/** childShapes lists the shapes that a shape applies to its value nodes. */
function childShapes(shapes: ShapeGraph, shape: rdfjs.Term): rdfjs.Term[] {
  return [
    ...SHAPE_LINKS.flatMap((name) => shapes.values(shape, name)),
    ...SHAPE_LISTS.flatMap((name) => shapes.values(shape, name)).flatMap(
      (head) => shapes.list(head) ?? [],
    ),
    ...siblingValueShapes(shapes, shape),
  ];
}

/** siblingValueShapes are the shapes `sh:qualifiedValueShapesDisjoint` also checks. */
function siblingValueShapes(
  shapes: ShapeGraph,
  shape: rdfjs.Term,
): rdfjs.Term[] {
  if (!shapes.isTrue(shape, "qualifiedValueShapesDisjoint")) return [];
  const own = shapes.values(shape, "qualifiedValueShape");
  return shapes.index
    .find(null, null, shape)
    .filter((quad) => quad.predicate.value.endsWith("#property"))
    .flatMap((quad) => shapes.values(quad.subject, "property"))
    .flatMap((sibling) => shapes.values(sibling, "qualifiedValueShape"))
    .filter((sibling) => !own.some((term) => term.equals(sibling)));
}
