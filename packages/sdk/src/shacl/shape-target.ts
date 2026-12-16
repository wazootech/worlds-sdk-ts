import type * as rdfjs from "@rdfjs/types";
import type { ShapeGraph } from "./shape-graph.ts";
import { collectReads, type ShapeRead } from "./shape-reads.ts";
import { termKey } from "./triple-index.ts";
import { RDF_TYPE, RDFS_CLASS, SH } from "./vocabulary.ts";

/** ShapeTarget is a shape that applies to nodes by itself, and what checking it reads. */
export interface ShapeTarget {
  shape: rdfjs.Term;

  /** classes, nodes, subjectsOf and objectsOf say which nodes the shape applies to. */
  classes: rdfjs.Term[];
  nodes: Set<string>;
  subjectsOf: string[];
  objectsOf: string[];

  /** reads are the facts that can change whether a node passes, or is a target. */
  reads: ShapeRead[];
}

/** TARGETS are the properties that make a shape apply to nodes by itself. */
const TARGETS = [
  "targetClass",
  "targetNode",
  "targetSubjectsOf",
  "targetObjectsOf",
].map((name) => SH + name);

/** findTargets lists the active shapes that have a target. */
export function findTargets(shapes: ShapeGraph): ShapeTarget[] {
  const nodes = new Map<string, rdfjs.Term>();
  for (const quad of shapes.index) {
    const { subject, predicate, object } = quad;
    if (
      TARGETS.includes(predicate.value) ||
      isClassShape(shapes, object, quad)
    ) {
      nodes.set(termKey(subject), subject);
    }
  }
  return [...nodes.values()]
    .filter((shape) => !shapes.isTrue(shape, "deactivated"))
    .map((shape) => readTarget(shapes, shape));
}

/** isClassShape recognizes a shape that is also a class, which targets its instances. */
function isClassShape(
  shapes: ShapeGraph,
  type: rdfjs.Term,
  quad: rdfjs.Quad,
): boolean {
  return (
    quad.predicate.value === RDF_TYPE &&
    type.value === RDFS_CLASS &&
    shapes.index
      .find(quad.subject)
      .some((other) => other.predicate.value.startsWith(SH))
  );
}

function readTarget(shapes: ShapeGraph, shape: rdfjs.Term): ShapeTarget {
  const classes = shapes.values(shape, "targetClass");
  const types = shapes.objects(shape, RDF_TYPE);
  if (types.some((type) => type.value === RDFS_CLASS)) classes.push(shape);
  const iris = (name: string) =>
    shapes.values(shape, name).map((term) => term.value);
  const subjectsOf = iris("targetSubjectsOf");
  const objectsOf = iris("targetObjectsOf");
  const here = (predicate: string, inverse: boolean): ShapeRead => ({
    via: [],
    predicate,
    inverse,
  });
  return {
    shape,
    classes,
    nodes: new Set(shapes.values(shape, "targetNode").map(termKey)),
    subjectsOf,
    objectsOf,
    reads: [
      ...(classes.length > 0 ? [here(RDF_TYPE, false)] : []),
      ...subjectsOf.map((predicate) => here(predicate, false)),
      ...objectsOf.map((predicate) => here(predicate, true)),
      ...collectReads(shapes, shape),
    ],
  };
}
