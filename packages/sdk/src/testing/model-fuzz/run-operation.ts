import type { WorldsSdkInterface } from "@/client/client.ts";
import type { SparqlResponse } from "@/client/sparql-engine/mod.ts";
import { toModelQuad, fromModelQuad } from "./to-model-quad.ts";
import { writeQuery, writeUpdate } from "./write-sparql.ts";
import { documentText, writeDocument } from "./write-term.ts";
import type {
  ModelOperation,
  ModelQuad,
  ModelQuery,
  SerializedFormat,
} from "./model-types.ts";

/** requestFor renders the text an operation sends, for failure messages. */
export function requestFor(operation: ModelOperation): string {
  switch (operation.op) {
    case "importQuads":
      return `import ${operation.mode} quads:\n${writeDocument(operation.quads, false, {})}`;
    case "importText":
      return (
        `import ${operation.mode} ${operation.format}${operation.escape ? " (escaped)" : ""}:\n` +
        documentText(operation)
      );
    case "update":
      return `update:\n${writeUpdate(operation.steps)}`;
    case "roundTrip":
      return `export as ${operation.format}, then import it with mode replace`;
  }
}

/** runOperation performs one operation on a WorldsSdk. */
export async function runOperation(
  sdk: WorldsSdkInterface,
  operation: ModelOperation,
): Promise<void> {
  switch (operation.op) {
    case "importQuads":
      await sdk.import({
        mode: operation.mode,
        source: { kind: "quads", quads: operation.quads.map(fromModelQuad) },
      });
      return;
    case "importText": {
      const { format, mode } = operation;
      const data = documentText(operation);
      await sdk.import({
        mode,
        source: { kind: "serialized", data, contentType: format },
      });
      return;
    }
    case "update":
      await sdk.sparql({ query: writeUpdate(operation.steps) });
      return;
    case "roundTrip":
      await roundTrip(sdk, operation.format);
      return;
  }
}

async function roundTrip(
  sdk: WorldsSdkInterface,
  format: SerializedFormat | "quads",
) {
  if (format === "quads") {
    const exported = await sdk.export({ format: { kind: "quads" } });
    if (exported.kind !== "quads")
      throw new Error(`export returned ${exported.kind}`);
    return await sdk.import({
      mode: "replace",
      source: { kind: "quads", quads: exported.quads },
    });
  }
  const exported = await sdk.export({
    format: { kind: "serialized", contentType: format },
  });
  if (exported.kind !== "serialized")
    throw new Error(`export returned ${exported.kind}`);
  await sdk.import({
    mode: "replace",
    source: { kind: "serialized", data: exported.data, contentType: format },
  });
}

/** storedQuads reads every quad a WorldsSdk holds. */
export async function storedQuads(
  sdk: WorldsSdkInterface,
): Promise<ModelQuad[]> {
  const exported = await sdk.export({ format: { kind: "quads" } });
  if (exported.kind !== "quads")
    throw new Error(`export returned ${exported.kind}`);
  return exported.quads.map(toModelQuad);
}

const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/**
 * normalizeValue removes legitimate differences from a JSON result value:
 * blank node labels, the case of language tags, an explicit xsd:string
 * datatype, and object key order.
 */
function normalizeValue(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item));
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (record.type === "bnode") return "_:";
  const out: Record<string, unknown> = {};
  for (const name of Object.keys(record).sort()) {
    const item = record[name];
    if (name === "datatype" && item === XSD_STRING) continue;
    const lower = name === "xml:lang" || (key === "lang" && name === "value");
    out[name] =
      lower && typeof item === "string"
        ? item.toLowerCase()
        : normalizeValue(item, name === "value" ? key : name);
  }
  return out;
}

/** normalizeResponse turns a SPARQL answer into sorted, comparable lines. */
export function normalizeResponse(response: SparqlResponse): string[] {
  if (response.kind === "ask") return [`ask ${response.data.boolean}`];
  if (response.kind !== "select") return [response.kind];
  return response.data.results.bindings
    .map((row) => JSON.stringify(normalizeValue(row)))
    .sort();
}

/** readQuery runs a query and returns its normalized answer. */
export async function readQuery(
  sdk: WorldsSdkInterface,
  query: ModelQuery,
): Promise<string[]> {
  return normalizeResponse(await sdk.sparql({ query: writeQuery(query) }));
}
