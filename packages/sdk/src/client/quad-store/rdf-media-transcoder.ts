import type * as rdfjs from "@rdfjs/types";
import {
  parseTurtleQuads,
  serializeTurtle,
  type TurtleFormat,
} from "@wazootech/sparql-engine";
import type {
  ExportRequest,
  ExportResponse,
  ImportSource,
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

/** RdfMediaTranscoder converts between SDK import sources, RDF/JS quads and export responses. */
export class RdfMediaTranscoder {
  /** parseDocument reads a supported RDF document with its original blank node labels. */
  static parseDocument(data: string, contentType?: string): rdfjs.Quad[] {
    getFormat(contentType);
    return parseTurtleQuads(data);
  }

  /** parse scopes blank nodes to serialized documents and preserves supplied RDF/JS terms. */
  static parse(source: ImportSource): rdfjs.Quad[] {
    switch (source.kind) {
      case "quads":
        return Array.from(source.quads);
      case "dataset":
        return Array.from(source.dataset);
      case "serialized": {
        const quads = RdfMediaTranscoder.parseDocument(
          source.data,
          source.contentType,
        );
        return labelDocumentBlankNodes(quads, source.data);
      }
      default:
        throw new Error("Unsupported import source kind");
    }
  }

  /** serialize returns the requested RDF representation of the supplied quads. */
  static serialize(
    quads: rdfjs.Quad[],
    request: ExportRequest,
  ): ExportResponse {
    if (request.format.kind === "quads") {
      return { kind: "quads", quads };
    }

    if (request.format.kind === "serialized") {
      const { contentType, engineFormat } = getFormat(
        request.format.contentType,
      );
      const data = serializeTurtle(quads, { format: engineFormat });

      return { kind: "serialized", data, contentType };
    }

    throw new Error("Invalid format requested");
  }

  /** serializeStream drains a store match before writing the requested representation. */
  static async serializeStream(
    stream: rdfjs.Stream<rdfjs.Quad>,
    request: ExportRequest,
  ): Promise<ExportResponse> {
    return RdfMediaTranscoder.serialize(
      await collectQuadsFromStream(stream),
      request,
    );
  }
}
