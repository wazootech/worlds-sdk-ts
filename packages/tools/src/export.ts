import type {
  ExportRequest,
  ExportResponse,
} from "@wazootech/worlds-sdk/quad-store";
import { type WorldsTool, worldsTool } from "./tool-result.ts";
import { EXPORT_RDF_TOOL_DESCRIPTION } from "./descriptions.ts";
import { z } from "zod";

const exportRdfSchema = z.object({
  format: z.object({
    kind: z.literal("serialized").describe("Desired output format."),
    contentType: z
      .string()
      .optional()
      .describe(
        "The MIME type of the exported data. Usually 'text/turtle' or 'application/n-triples'.",
      ),
  }),
});

/** ExportRdfInput is what the model sends to exportRdf, read from its schema. */
export type ExportRdfInput = z.infer<typeof exportRdfSchema>;

/**
 * createExportRdfTool creates an AI SDK tool for exporting RDF data from a Worlds SDK client.
 *
 * @param client The Worlds SDK client instance.
 * @returns An AI SDK tool for exporting RDF data.
 */
export function createExportRdfTool(client: {
  export(request: ExportRequest): Promise<ExportResponse>;
}): WorldsTool<ExportRdfInput> {
  return worldsTool({
    description: EXPORT_RDF_TOOL_DESCRIPTION,
    inputSchema: exportRdfSchema,
    execute: async (request: ExportRdfInput) => {
      try {
        const exportRequest: ExportRequest = {
          format: {
            kind: "serialized",
            contentType: request.format.contentType,
          },
        };
        const response = await client.export(exportRequest);
        return {
          success: true,
          data: response.kind === "serialized" ? response.data : null,
        };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        };
      }
    },
  });
}
