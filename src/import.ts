import type { ImportRequest } from "@wazootech/worlds-sdk/quad-store";
import { type WorldsTool, worldsTool } from "./tool-result.ts";
import { IMPORT_RDF_TOOL_DESCRIPTION } from "./descriptions.ts";
import { z } from "zod";

const importRdfSchema = z.object({
  mode: z
    .enum(["merge", "replace"])
    .optional()
    .describe("Mode of import (defaults to 'merge')."),
  source: z.object({
    kind: z
      .literal("serialized")
      .describe("The kind of data source. Always use 'serialized'."),
    data: z.string().describe("The serialized RDF data to import."),
    contentType: z
      .string()
      .optional()
      .describe(
        "The MIME type of the data. Usually 'text/turtle' or 'application/n-triples'.",
      ),
  }),
});

/** ImportRdfInput is what the model sends to importRdf, read from its schema. */
export type ImportRdfInput = z.infer<typeof importRdfSchema>;

/**
 * createImportRdfTool creates an AI SDK tool for importing RDF data into a Worlds SDK client.
 *
 * @param client The Worlds SDK client instance.
 * @returns An AI SDK tool for importing RDF data.
 */
export function createImportRdfTool(client: {
  import(request: ImportRequest): Promise<unknown>;
}): WorldsTool<ImportRdfInput> {
  return worldsTool({
    description: IMPORT_RDF_TOOL_DESCRIPTION,
    inputSchema: importRdfSchema,
    execute: async (request: ImportRdfInput) => {
      try {
        const importRequest: ImportRequest = {
          mode: request.mode ?? "merge",
          source: {
            kind: "serialized",
            data: request.source.data,
            contentType: request.source.contentType,
          },
        };
        await client.import(importRequest);
        return {
          success: true,
          message: "Data imported successfully.",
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
