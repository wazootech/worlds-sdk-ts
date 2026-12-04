import type * as rdfjs from "@rdfjs/types";
import { InvalidShapesError } from "./shacl-errors.ts";
import { compilePattern } from "./safe-pattern.ts";
import { ShapeGraph } from "./shape-graph.ts";
import { expandPath } from "./shape-path.ts";
import { collectReads } from "./shape-reads.ts";
import { localName, SHAPE_RULES, SHAPE_TYPES } from "./shape-rules.ts";
import { findTargets, type ShapeTarget } from "./shape-target.ts";
import { termKey } from "./triple-index.ts";
import {
  OWL_IMPORTS,
  RDF_TYPE,
  SH,
  SHAPE_LINKS,
  SHAPE_LISTS,
} from "./vocabulary.ts";

/** CompiledShapes is a shapes graph that has been checked and is ready to use. */
export interface CompiledShapes {
  graph: ShapeGraph;
  targets: ShapeTarget[];
}

/** LISTS are the properties whose value is an RDF list. */
const LISTS = [...SHAPE_LISTS, "in", "languageIn", "ignoredProperties"];

/**
 * compileShapes checks a shapes graph and works out what each shape reads. SHACL
 * ignores a misspelled property, and a validator may stop on one it doesn't know.
 * Both are refused here, when the shapes are written, so that a shape is either
 * enforced on every later write or never stored.
 *
 * @throws {InvalidShapesError} when a shape can't be enforced.
 */
export function compileShapes(quads: Iterable<rdfjs.Quad>): CompiledShapes {
  const graph = new ShapeGraph(quads);
  const problems = new Set<string>();
  for (const quad of graph.index) {
    for (const problem of checkQuad(graph, quad)) problems.add(problem);
  }
  // Every shape is followed, so that one without a target is checked as well.
  for (const shape of shapesIn(graph)) {
    for (const problem of attempt(() => collectReads(graph, shape))) {
      problems.add(problem);
    }
  }
  if (problems.size > 0) throw new InvalidShapesError([...problems]);
  return { graph, targets: findTargets(graph) };
}

/** shapesIn lists the nodes with a SHACL property, each once. */
function shapesIn(graph: ShapeGraph): Iterable<rdfjs.Term> {
  const shapes = new Map<string, rdfjs.Term>();
  for (const { subject, predicate } of graph.index) {
    if (predicate.value.startsWith(SH)) shapes.set(termKey(subject), subject);
  }
  return shapes.values();
}

function* checkQuad(graph: ShapeGraph, quad: rdfjs.Quad): Generator<string> {
  const { subject, predicate, object } = quad;
  if (predicate.value === OWL_IMPORTS) {
    yield "owl:imports is not supported: add the imported shapes to the graph.";
  }
  if (predicate.value === RDF_TYPE && object.value.startsWith(SH)) {
    const type = localName(object.value);
    if (!SHAPE_TYPES.includes(type)) yield `sh:${type} is not supported.`;
  }
  if (!predicate.value.startsWith(SH)) return;

  const name = localName(predicate.value);
  const rule = Object.hasOwn(SHAPE_RULES, name) ? SHAPE_RULES[name] : undefined;
  if (!rule) {
    yield `sh:${name} is not supported.`;
    return;
  }
  const where = describe(subject);
  if (rule.accepts && !rule.accepts(object)) {
    yield `sh:${name} must be ${rule.expected}${where}.`;
  }
  if (rule.single && graph.values(subject, name).length > 1) {
    yield `sh:${name} is set more than once${where}.`;
  }
  if (rule.needsPath && graph.values(subject, "path").length === 0) {
    yield `sh:${name} needs an sh:path${where}.`;
  }
  yield* checkValue(graph, quad, name, where);
}

function* checkValue(
  graph: ShapeGraph,
  { subject, object }: rdfjs.Quad,
  name: string,
  where: string,
): Generator<string> {
  const children: rdfjs.Term[] = SHAPE_LINKS.includes(name) ? [object] : [];
  if (LISTS.includes(name)) {
    const members = graph.list(object);
    if (!members) yield `sh:${name} must be a list${where}.`;
    if (SHAPE_LISTS.includes(name)) children.push(...(members ?? []));
  }
  for (const child of children) {
    if (!graph.isDefined(child)) {
      yield `sh:${name} refers to ${child.value}, which has no definition.`;
    }
  }
  const hasPath = (shape: rdfjs.Term) => graph.values(shape, "path").length > 0;
  if (name === "property" && !hasPath(object)) {
    yield `sh:property needs a shape with an sh:path${where}.`;
  }
  // The validator would check the outer property and skip the inner one.
  if (name === "and" && hasPath(subject) && children.some(hasPath)) {
    yield `sh:and can't hold property shapes when it has an sh:path itself${where}.`;
  }
  if (name === "path") yield* attempt(() => expandPath(object, graph));
  if (name === "pattern") {
    const [flags] = graph.values(subject, "flags");
    const problem = `sh:pattern "${object.value}" can't be used: `;
    yield* attempt(() => compilePattern(object.value, flags?.value), problem);
  }
}

/** attempt turns an exception into a problem. */
function* attempt(action: () => unknown, prefix = ""): Generator<string> {
  try {
    action();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    yield `${prefix}${reason.replace(/\.?$/, ".")}`;
  }
}

function describe(node: rdfjs.Term): string {
  return node.termType === "NamedNode" ? ` (on ${node.value})` : "";
}
