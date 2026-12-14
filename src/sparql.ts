import type {
  SparqlRequest,
  SparqlResponse,
} from "@wazootech/worlds-sdk/sparql-engine";
import { type WorldsTool, worldsTool } from "./tool-result.ts";
import { EXECUTE_SPARQL_TOOL_DESCRIPTION } from "./descriptions.ts";
import { z } from "zod";
import { isReadOnlySparql } from "./sparql-guard.ts";

/**
 * MAX_SPARQL_TIMEOUT_MS is the longest timeout the model may ask for. It matches
 * the hosted Worlds API's default SPARQL timeout (worlds-api
 * `src/lib/abuse/limits.ts`), so an in-process engine gets the same bound.
 */
const MAX_SPARQL_TIMEOUT_MS = 5000;

/**
 * ExecuteSparqlOptions defines the configuration options for the executeSparql tool.
 */
export interface ExecuteSparqlOptions {
  /**
   * allowUpdates controls whether the tool permits SPARQL UPDATE operations (e.g., INSERT, DELETE).
   * @default false
   */
  allowUpdates?: boolean;
}

/**
 * createExecuteSparqlTool creates an AI SDK tool for executing SPARQL queries
 * against a Worlds SDK client.
 *
 * @param client The Worlds SDK client instance.
 * @param options Configuration options for the tool.
 * @returns An AI SDK tool for executing SPARQL queries.
 */
export interface ExecuteSparqlInput {
  query: string;
  baseIri?: string;
  timeoutMs?: number;
}

const ExecuteSparqlInput: z.ZodType<ExecuteSparqlInput, ExecuteSparqlInput> =
  z.object({
    query: z
      .string()
      .describe(
        "The SPARQL query string to execute. Read-only queries (SELECT, ASK, CONSTRUCT, DESCRIBE) are allowed by default. Always include a bounded LIMIT.",
      ),
    baseIri: z.string().optional().describe("Base IRI for query execution."),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        `Query timeout in milliseconds. Values above ${MAX_SPARQL_TIMEOUT_MS} are lowered to it.`,
      ),
  });

export function createExecuteSparqlTool(
  client: { sparql(request: SparqlRequest): Promise<SparqlResponse> },
  options?: ExecuteSparqlOptions,
): WorldsTool<ExecuteSparqlInput> {
  return worldsTool({
    description: EXECUTE_SPARQL_TOOL_DESCRIPTION,
    inputSchema: ExecuteSparqlInput,
    execute: async (request: ExecuteSparqlInput) => {
      const allowUpdates = options?.allowUpdates ?? false;
      if (!allowUpdates) {
        if (!isReadOnlySparql(request.query, request.baseIri)) {
          return {
            success: false,
            error:
              "SPARQL updates are disabled for this agent tool. Please execute read-only queries (SELECT, ASK, CONSTRUCT, DESCRIBE).",
          };
        }
      }

      try {
        const response = await client.sparql(clampTimeout(request));
        return {
          success: true,
          data:
            response.kind === "void"
              ? null
              : (response as { data?: unknown }).data,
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

/** clampTimeout lowers a model-supplied timeout to MAX_SPARQL_TIMEOUT_MS. */
function clampTimeout(request: ExecuteSparqlInput): ExecuteSparqlInput {
  if (request.timeoutMs === undefined) return request;
  const timeoutMs = Math.min(request.timeoutMs, MAX_SPARQL_TIMEOUT_MS);
  return { ...request, timeoutMs };
}
