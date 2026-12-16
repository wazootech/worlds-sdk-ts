import type * as rdfjs from "@rdfjs/types";
import { termKey } from "@wazootech/sparql-engine/term";
import type { Patch } from "./patch.ts";

/** QuadChange is one buffered operation on a quad. */
export interface QuadChange {
  /** quad is the quad to insert or delete. */
  quad: rdfjs.Quad;

  /** insert is true for an insertion and false for a deletion. */
  insert: boolean;
}

/**
 * buildNetPatch turns operations, in the order they were made, into the patch
 * with the same result. The last operation on a quad wins, whether or not the
 * store holds it, so no quad is in both halves of the patch.
 */
export function buildNetPatch(changes: readonly QuadChange[]): Patch {
  // Operations of one kind cannot contradict each other, so an import needs no keys.
  const mixed = changes.some(({ insert }) => insert !== changes[0]!.insert);
  const net = mixed ? [...lastChanges(changes).values()] : changes;
  return {
    insertions: net.filter(({ insert }) => insert).map(({ quad }) => quad),
    deletions: net.filter(({ insert }) => !insert).map(({ quad }) => quad),
  };
}

/** lastChanges maps each quad's key to the last operation on it. */
function lastChanges(changes: readonly QuadChange[]): Map<string, QuadChange> {
  return new Map(changes.map((change) => [quadKey(change.quad), change]));
}

/** quadKey identifies a quad by its four terms. */
function quadKey(quad: rdfjs.Quad): string {
  return JSON.stringify(
    [quad.subject, quad.predicate, quad.object, quad.graph].map(termKey),
  );
}
