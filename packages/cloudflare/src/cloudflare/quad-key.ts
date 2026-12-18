import type * as rdfjs from "@rdfjs/types";
import { termKey } from "@wazootech/sparql-engine/term";

/**
 * quadKey identifies a quad in memory: the engine's termKey of each position,
 * the same term identity every store uses, as a JSON array so no key can run
 * into the next. It is never stored; rows are keyed by `hashQuads`.
 */
export function quadKey(quad: rdfjs.Quad): string {
  return JSON.stringify(
    [quad.subject, quad.predicate, quad.object, quad.graph].map(termKey),
  );
}
