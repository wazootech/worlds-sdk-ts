import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { RdfjsStoreLike } from "@/client/quad-store/mod.ts";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import { SHAPES_GRAPHS } from "./vocabulary.ts";

const { namedNode } = DataFactory;

/**
 * ShaclSource reads a world as it is before a write. Return each quad in every
 * graph it is stored in, inferred ones included. Once a call has found more than
 * `limit` quads it may stop: the check is refused either way.
 */
export interface ShaclSource {
  /** shapes returns the quads in all {@link SHAPES_GRAPHS}. */
  shapes(): Promise<rdfjs.Quad[]>;

  /** outgoing returns the facts of these subjects, all of them or only some properties. */
  outgoing(request: {
    subjects: rdfjs.Term[];
    predicates?: string[];
    limit: number;
  }): Promise<rdfjs.Quad[]>;

  /** incoming returns the facts with this property whose object is one of these. */
  incoming(request: {
    objects: rdfjs.Term[];
    predicate: string;
    limit: number;
  }): Promise<rdfjs.Quad[]>;
}

/** createRdfjsShaclSource reads from an RDF/JS store, one pattern at a time. */
export function createRdfjsShaclSource(
  store: Pick<RdfjsStoreLike, "match">,
): ShaclSource {
  const read = (...pattern: Parameters<RdfjsStoreLike["match"]>) =>
    collectQuadsFromStream(store.match(...pattern));

  return {
    async shapes() {
      const found: rdfjs.Quad[] = [];
      for (const graph of SHAPES_GRAPHS) {
        const quads = await read(null, null, null, namedNode(graph));
        for (const quad of quads) found.push(quad);
      }
      return found;
    },

    async outgoing({ subjects, predicates, limit }) {
      const wanted = predicates && new Set(predicates);
      const found: rdfjs.Quad[] = [];
      for (const subject of subjects) {
        for (const quad of await read(subject)) {
          if (!wanted || wanted.has(quad.predicate.value)) found.push(quad);
        }
        if (found.length > limit) break;
      }
      return found;
    },

    async incoming({ objects, predicate, limit }) {
      const property = namedNode(predicate);
      const found: rdfjs.Quad[] = [];
      for (const object of objects) {
        for (const quad of await read(null, property, object)) found.push(quad);
        if (found.length > limit) break;
      }
      return found;
    },
  };
}
