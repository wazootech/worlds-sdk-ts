import type { RdfjsStoreLike } from "./rdfjs-store-like.ts";
import type * as rdfjs from "@rdfjs/types";
import { MemoryStream } from "@wazootech/sparql-engine";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
} from "./quad-store-interface.ts";
import { RdfMediaTranscoder } from "./rdf-media-transcoder.ts";

export {
  collectQuadsFromStream,
  FORMATS,
  getFormat,
  type RdfFormat,
} from "./rdf-media-transcoder.ts";

/**
 * parseQuads parses serialized RDF into a quad stream for the given content type.
 */
export function parseQuads(
  data: string,
  contentType?: string,
): rdfjs.Stream<rdfjs.Quad> {
  return new MemoryStream(RdfMediaTranscoder.parseDocument(data, contentType));
}

/**
 * materializeImportQuads collects quads from an import source into an array.
 * Blank nodes of a serialized document get labels that no other document has;
 * quads and datasets keep the labels they come with.
 */
export async function materializeImportQuads(
  source: ImportRequest["source"],
): Promise<rdfjs.Quad[]> {
  return RdfMediaTranscoder.parse(source);
}

/**
 * exportQuadsResponse formats collected quads according to an export request.
 */
export function exportQuadsResponse(
  quads: rdfjs.Quad[],
  request: ExportRequest,
): ExportResponse {
  return RdfMediaTranscoder.serialize(quads, request);
}

/**
 * awaitDrainRemoveMatches waits for removeMatches(null, null, null, null) to finish.
 * Used by createRdfjsStoreCommitHandler for replace import commits; durable backends
 * honor isReplaceImportCommit in their commit patch handlers.
 */
export function awaitDrainRemoveMatches(store: RdfjsStoreLike): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const removalStream = store.removeMatches(null, null, null, null);
    removalStream.on("end", () => resolve());
    removalStream.on("error", (error) => reject(error));
  });
}
