import type * as rdfjs from "@rdfjs/types";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import { safeHashQuad } from "./rdfjs-quad-store-provenance.ts";

/** rememberQuadIds is safeHashQuad that hashes each quad object once. */
export function rememberQuadIds(): (quad: rdfjs.Quad) => string | null {
  const quadIds = new Map<rdfjs.Quad, string | null>();
  return (quad) => {
    const known = quadIds.get(quad);
    if (known !== undefined) return known;
    const quadId = safeHashQuad(quad);
    quadIds.set(quad, quadId);
    return quadId;
  };
}

/**
 * storedIds returns the IDs of the given quads that `store` holds now. It asks
 * the store about each ID once, in one pass when the store has hasMany.
 */
export async function storedIds(
  store: RdfjsStoreLike,
  quads: readonly rdfjs.Quad[],
  quadIdOf: (quad: rdfjs.Quad) => string | null,
): Promise<Set<string>> {
  const asked = new Map<string, rdfjs.Quad>();
  for (const quad of quads) {
    const quadId = quadIdOf(quad);
    if (quadId !== null) asked.set(quadId, quad);
  }
  const held = store.hasMany
    ? await store.hasMany([...asked.values()])
    : await holdsEach(store, [...asked.values()]);
  return new Set([...asked.keys()].filter((_, i) => held[i]));
}

/** holdsEach is hasMany for a store without it: one match per quad. */
async function holdsEach(
  store: RdfjsStoreLike,
  quads: readonly rdfjs.Quad[],
): Promise<boolean[]> {
  const held: boolean[] = [];
  for (const quad of quads) held.push(await holds(store, quad));
  return held;
}

/** holds says whether `store` has exactly this quad. */
async function holds(
  store: RdfjsStoreLike,
  quad: rdfjs.Quad,
): Promise<boolean> {
  const { subject, predicate, object, graph } = quad;
  const stream = store.match(subject, predicate, object, graph);
  return (await collectQuadsFromStream(stream)).length > 0;
}
