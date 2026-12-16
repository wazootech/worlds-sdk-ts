import type * as rdfjs from "@rdfjs/types";
import type { PathStep } from "./shape-path.ts";
import type { ShapeRead } from "./shape-reads.ts";
import type { ShapeTarget } from "./shape-target.ts";
import { termKey } from "./triple-index.ts";
import type { WorldState } from "./world-state.ts";

/** AffectedNode is a node whose result for a shape may change with a write. */
export interface AffectedNode {
  node: rdfjs.Term;
  target: ShapeTarget;
}

/**
 * findAffectedNodes starts at each changed fact and follows the shapes' reads
 * backwards to the nodes that see it. The facts after the write are enough for
 * that: whatever a node sees differently, the first changed fact on the way to it
 * is reached over facts the write didn't change. It keeps the nodes a shape
 * applies to after the write, as one it no longer applies to can't have a violation.
 */
export function findAffectedNodes(
  changed: readonly rdfjs.Quad[],
  targets: readonly ShapeTarget[],
  after: WorldState,
): AffectedNode[] {
  return targets.flatMap((target) => {
    const nodes = new Map<string, rdfjs.Term>();
    for (const read of target.reads) {
      for (const node of followBack(
        startNodes(changed, read),
        read.via,
        after,
      )) {
        nodes.set(termKey(node), node);
      }
    }
    return [...nodes.values()]
      .filter((node) => after.isTarget(node, target))
      .map((node) => ({ node, target }));
  });
}

/** startNodes are the nodes at which a read finds one of the changed facts. */
function startNodes(
  changed: readonly rdfjs.Quad[],
  read: ShapeRead,
): rdfjs.Term[] {
  return changed
    .filter(
      (quad) =>
        (read.predicate ?? quad.predicate.value) === quad.predicate.value,
    )
    .map((quad) => (read.inverse ? quad.object : quad.subject));
}

function followBack(
  start: rdfjs.Term[],
  via: PathStep[],
  after: WorldState,
): rdfjs.Term[] {
  let nodes = unique(start);
  for (const step of [...via].reverse()) {
    nodes = unique(
      nodes.flatMap((node) =>
        step.inverse
          ? after.outgoing(node, step.predicate)
          : after.incoming(node, step.predicate),
      ),
    );
  }
  return nodes;
}

function unique(nodes: rdfjs.Term[]): rdfjs.Term[] {
  return [...new Map(nodes.map((node) => [termKey(node), node])).values()];
}
