import type * as rdfjs from "@rdfjs/types";
import { RDF_FIRST } from "./vocabulary.ts";
import type { ShapeGraph } from "./shape-graph.ts";

/** PathStep follows one property, forwards or backwards. */
export interface PathStep {
  predicate: string;
  inverse: boolean;
}

/** MAX_ROUTES is how many ways one path may be followed. */
const MAX_ROUTES = 100;

/** UnsupportedPathError says why a path can't be used in a shape. */
export class UnsupportedPathError extends Error {}

/**
 * expandPath lists the ways to follow a SHACL property path, each as a sequence
 * of steps. Alternatives and optional steps become separate routes. A path that
 * repeats without end has no such list, so it is refused.
 */
export function expandPath(
  path: rdfjs.Term,
  shapes: ShapeGraph,
  depth = 0,
): PathStep[][] {
  if (path.termType === "NamedNode") {
    return [[{ predicate: path.value, inverse: false }]];
  }
  if (path.termType !== "BlankNode") {
    throw new UnsupportedPathError(
      "A path must be an IRI or a path expression.",
    );
  }
  if (depth > 20)
    throw new UnsupportedPathError("A path is nested too deeply.");

  if (shapes.objects(path, RDF_FIRST).length > 0) {
    return members(path, shapes).reduce<PathStep[][]>(
      (routes, member) => join(routes, expandPath(member, shapes, depth + 1)),
      [[]],
    );
  }
  for (const endless of ["zeroOrMorePath", "oneOrMorePath"]) {
    if (shapes.values(path, endless).length > 0) {
      throw new UnsupportedPathError(`Worlds does not support sh:${endless}.`);
    }
  }
  const [inverse] = shapes.values(path, "inversePath");
  if (inverse) {
    if (inverse.termType !== "NamedNode") {
      throw new UnsupportedPathError("sh:inversePath must name one property.");
    }
    return [[{ predicate: inverse.value, inverse: true }]];
  }
  const [optional] = shapes.values(path, "zeroOrOnePath");
  if (optional) return [[], ...expandPath(optional, shapes, depth + 1)];
  const [alternatives] = shapes.values(path, "alternativePath");
  if (alternatives) {
    return limit(
      members(alternatives, shapes).flatMap((member) =>
        expandPath(member, shapes, depth + 1),
      ),
    );
  }
  throw new UnsupportedPathError("A path expression is empty.");
}

/** formatPath writes the routes of a path the way SPARQL would. */
export function formatPath(routes: PathStep[][]): string {
  return routes
    .filter((steps) => steps.length > 0)
    .map((steps) =>
      steps
        .map((step) => (step.inverse ? `^${step.predicate}` : step.predicate))
        .join("/"),
    )
    .join("|");
}

function members(head: rdfjs.Term, shapes: ShapeGraph): rdfjs.Term[] {
  const list = shapes.list(head);
  if (list === undefined || list.length === 0) {
    throw new UnsupportedPathError("A path has a broken or empty list.");
  }
  return list;
}

function join(left: PathStep[][], right: PathStep[][]): PathStep[][] {
  return limit(left.flatMap((start) => right.map((end) => [...start, ...end])));
}

function limit(routes: PathStep[][]): PathStep[][] {
  if (routes.length <= MAX_ROUTES) return routes;
  throw new UnsupportedPathError(`A path has more than ${MAX_ROUTES} routes.`);
}
