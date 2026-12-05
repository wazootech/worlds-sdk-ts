import {
  type Client,
  exportWorld,
  importWorld,
} from "@wazootech/worlds-client";
import { parseTurtleQuads, serializeTurtle } from "@wazootech/sparql-engine";
import {
  exportQuadsResponse,
  materializeImportQuads,
} from "@/client/quad-store/rdf-formats.ts";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
  QuadStoreInterface,
} from "@/client/quad-store/mod.ts";

/**
 * RemoteQuadStore implements QuadStoreInterface by delegating to the Worlds
 * data-plane API via @wazootech/worlds-client.
 *
 * Limitations vs local backends:
 * - `import.mode` is ignored (the API always merges). Replace semantics are
 *   not supported by the data-plane API.
 * - `export` does not support QuadFilter (include/exclude) scoping.
 */
export class RemoteQuadStore implements QuadStoreInterface {
  constructor(
    private readonly client: Client,
    private readonly worldId: string,
  ) {}

  async import(request: ImportRequest): Promise<void> {
    let data: string;
    let contentType: string;

    if (request.source.kind === "serialized") {
      data = request.source.data;
      contentType = request.source.contentType ?? "application/n-quads";
    } else {
      const quads = await materializeImportQuads(request.source);
      data = serializeTurtle(quads, { format: "n-quads" });
      contentType = "application/n-quads";
    }

    const result = await importWorld({
      client: this.client,
      path: { worldId: this.worldId },
      body: { data, contentType },
    });

    if (result.error) {
      throw new Error(
        `Import failed: ${result.error.error.code} — ${result.error.error.message}`,
      );
    }
  }

  async export(request: ExportRequest): Promise<ExportResponse> {
    const text = await this.readNQuads();
    return exportQuadsResponse(parseTurtleQuads(text), request);
  }

  /**
   * readNQuads reads the whole world as N-Quads, which keeps term types and
   * named graphs. The API returns the whole world in one response when no
   * limit is given, but it signals any further page with X-Next-Offset.
   */
  private async readNQuads(): Promise<string> {
    const pages: string[] = [];
    let offset: string | undefined;
    do {
      const result = await exportWorld({
        client: this.client,
        path: { worldId: this.worldId },
        query: { format: "application/n-quads", offset },
        parseAs: "text",
      });
      if (result.error) {
        throw new Error(
          `Export failed: ${result.error.error.code} — ${result.error.error.message}`,
        );
      }
      pages.push(String(result.data));
      offset = result.response?.headers.get("X-Next-Offset") ?? undefined;
    } while (offset !== undefined);
    return pages.join("\n");
  }
}
