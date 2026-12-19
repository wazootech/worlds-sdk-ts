import type {
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import { hashQuad } from "@/client/quad-store/mod.ts";
import { collectQuadsFromStream } from "@/client/quad-store/rdf-media-transcoder.ts";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";

/**
 * queryProvenance resolves quads matching the RDF pattern and pairs each with
 * its sidecar records and supersedes chain. Quads written before provenance
 * recording return with empty records rather than failing.
 */
export async function queryProvenance(
  store: RdfjsStoreLike,
  provenanceStore: ProvenanceStore,
  request: ProvenanceQueryRequest,
): Promise<ProvenanceQueryResponse> {
  const { subject, predicate, object, limit } = request;
  const stream = store.match(
    subject ?? null,
    predicate ?? null,
    object ?? null,
  );
  const quads = (await collectQuadsFromStream(stream)).slice(0, limit);
  const results = await Promise.all(
    quads.map(async (quad) => {
      const quadId = hashQuad(quad);
      return {
        quadId,
        quad,
        records: await provenanceStore.list({ quadId }),
        history: await provenanceStore.history(quadId),
      };
    }),
  );
  return { results };
}
