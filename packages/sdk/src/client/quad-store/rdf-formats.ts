import type { RdfjsStoreLike } from "./rdfjs-store-like.ts";
import type * as rdfjs from "@rdfjs/types";
import {
  MemoryStream,
  parseTurtleQuads,
  serializeTurtle,
  type TurtleFormat,
} from "@wazootech/sparql-engine";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
} from "./quad-store-interface.ts";
import { labelDocumentBlankNodes } from "./label-document-blank-nodes.ts";

/**
 * RdfFormat specifies content type configuration mapping for parser/writer facilities.
 */
export interface RdfFormat {
  contentType: string;
  engineFormat: TurtleFormat;
}

/**
 * FORMATS is a map of content types to supported RdfFormats. The engine's
 * TriG grammar is a Turtle/N-Triples/N-Quads superset, so parsing is uniform
 * across formats; the dialect only constrains serialization. `text/n3` maps
 * to the Turtle writer (the engine covers the N3 subset that is valid
 * Turtle/TriG).
 */
export const FORMATS: Record<string, RdfFormat> = {
  "text/turtle": { contentType: "text/turtle", engineFormat: "turtle" },
  "application/trig": {
    contentType: "application/trig",
    engineFormat: "turtle",
  },
  "application/n-quads": {
    contentType: "application/n-quads",
    engineFormat: "n-quads",
  },
  "application/n-triples": {
    contentType: "application/n-triples",
    engineFormat: "n-triples",
  },
  "text/n3": { contentType: "text/n3", engineFormat: "turtle" },
};

/**
 * getFormat resolves the RdfFormat for a content type, ignoring media-type
 * parameters such as `charset`. It defaults to N-Quads when no type is given,
 * and throws for a type it can't read or write rather than guessing.
 */
export function getFormat(contentType: string | undefined): RdfFormat {
  const mediaType = contentType?.split(";")[0].trim().toLowerCase();
  if (!mediaType) return FORMATS["application/n-quads"];
  const format = Object.hasOwn(FORMATS, mediaType)
    ? FORMATS[mediaType]
    : undefined;
  if (!format) {
    const supported = Object.keys(FORMATS).join(", ");
    throw new Error(
      `Unsupported RDF content type: ${contentType}. Use one of ${supported}.`,
    );
  }
  return format;
}

/**
 * parseQuads parses serialized RDF into a quad stream for the given content type.
 */
export function parseQuads(
  data: string,
  contentType?: string,
): rdfjs.Stream<rdfjs.Quad> {
  getFormat(contentType);
  return new MemoryStream(parseTurtleQuads(data));
}

/**
 * collectQuadsFromStream drains an RDF/JS quad stream into an array.
 */
export function collectQuadsFromStream(
  stream: rdfjs.Stream<rdfjs.Quad>,
): Promise<rdfjs.Quad[]> {
  const quads: rdfjs.Quad[] = [];
  return new Promise<rdfjs.Quad[]>((resolve, reject) => {
    stream.on("data", (quad: rdfjs.Quad) => quads.push(quad));
    stream.on("end", () => resolve(quads));
    stream.on("error", reject);
  });
}

/**
 * materializeImportQuads collects quads from an import source into an array.
 * Blank nodes of a serialized document get labels that no other document has;
 * quads and datasets keep the labels they come with.
 */
export async function materializeImportQuads(
  source: ImportRequest["source"],
): Promise<rdfjs.Quad[]> {
  if (source.kind === "quads") {
    return Array.from(source.quads);
  }

  if (source.kind === "dataset") {
    return Array.from(source.dataset);
  }

  if (source.kind === "serialized") {
    const parsedStream = parseQuads(source.data, source.contentType);
    const quads = await collectQuadsFromStream(parsedStream);
    return labelDocumentBlankNodes(quads, source.data);
  }

  throw new Error("Unsupported import source kind");
}

/**
 * exportQuadsResponse formats collected quads according to an export request.
 */
export function exportQuadsResponse(
  quads: rdfjs.Quad[],
  request: ExportRequest,
): ExportResponse {
  if (request.format.kind === "quads") {
    return { kind: "quads", quads };
  }

  if (request.format.kind === "serialized") {
    const { contentType, engineFormat } = getFormat(request.format.contentType);
    const data = serializeTurtle(quads, { format: engineFormat });

    return { kind: "serialized", data, contentType };
  }

  throw new Error("Invalid format requested");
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
