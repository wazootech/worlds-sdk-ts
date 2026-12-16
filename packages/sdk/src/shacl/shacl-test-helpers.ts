import type * as rdfjs from "@rdfjs/types";
import { MemoryStore, parseTurtleQuads } from "@wazootech/sparql-engine";
import type { TransactionContext } from "@/client/quad-store/mod.ts";
import { createRdfjsShaclSource } from "./shacl-source.ts";
import { ShaclViolationError } from "./shacl-errors.ts";
import { validateWrite } from "./validate-write.ts";
import type { ValidateWriteResult } from "./validate-write.ts";
import { SHAPES_GRAPH } from "./vocabulary.ts";

const PREFIXES = `
  PREFIX : <https://example.org/>
  PREFIX sh: <http://www.w3.org/ns/shacl#>
  PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
  PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
`;

/** turtle parses Turtle or TriG that uses the test prefixes. */
export function turtle(data: string): rdfjs.Quad[] {
  return parseTurtleQuads(PREFIXES + data) as rdfjs.Quad[];
}

/** inShapesGraph parses shapes into the graph that holds them. */
export function inShapesGraph(shapes: string): rdfjs.Quad[] {
  return turtle(`<${SHAPES_GRAPH}> { ${shapes} }`);
}

/** TestWrite describes a write to a small world in Turtle. */
export interface TestWrite {
  shapes?: string;
  stored?: string;
  add?: string;
  remove?: string;
  addShapes?: string;
  context?: TransactionContext;
  maxCheckedFacts?: number;
}

/** check runs a write through validateWrite. */
export async function check(write: TestWrite): Promise<ValidateWriteResult> {
  const store = new MemoryStore([
    ...inShapesGraph(write.shapes ?? ""),
    ...turtle(write.stored ?? ""),
  ]);
  return await validateWrite({
    patch: {
      insertions: [
        ...turtle(write.add ?? ""),
        ...inShapesGraph(write.addShapes ?? ""),
      ],
      deletions: turtle(write.remove ?? ""),
    },
    context: write.context,
    source: createRdfjsShaclSource(store),
    maxCheckedFacts: write.maxCheckedFacts,
  });
}

/** warningsOf returns `severity node path constraint` for each new non-blocking result. */
export async function warningsOf(write: TestWrite): Promise<string[]> {
  const { warnings } = await check(write);
  return warnings
    .map(({ severity, focusNode, path, constraint }) =>
      [severity, focusNode, path, constraint]
        .filter(Boolean)
        .join(" ")
        .replaceAll("https://example.org/", ":"),
    )
    .sort();
}

/** violationsOf returns `node path constraint` for each violation; none when the write is fine. */
export async function violationsOf(write: TestWrite): Promise<string[]> {
  try {
    await check(write);
    return [];
  } catch (error) {
    if (!(error instanceof ShaclViolationError)) throw error;
    return error.violations
      .map(({ focusNode, path, constraint }) =>
        [focusNode, path, constraint]
          .filter(Boolean)
          .join(" ")
          .replaceAll("https://example.org/", ":"),
      )
      .sort();
  }
}
