import { writeTerm, writeTriple } from "./write-term.ts";
import type {
  ModelGraphTarget,
  ModelPattern,
  ModelQuad,
  ModelQuery,
  UpdateStep,
} from "./model-types.ts";

/** inGraph wraps a group in the graph a pattern targets. */
function inGraph(graph: ModelGraphTarget, body: string): string {
  if (graph === undefined) return body;
  return `GRAPH ${graph === "named" ? "?g" : writeTerm(graph)} { ${body} }`;
}

/** writePattern writes a triple pattern; unbound positions are ?s, ?p and ?o. */
export function writePattern(pattern: ModelPattern): string {
  const { subject, predicate, object } = pattern;
  const triple = [
    subject ? writeTerm(subject) : "?s",
    predicate ? writeTerm(predicate) : "?p",
    object ? writeTerm(object) : "?o",
  ].join(" ");
  return inGraph(pattern.graph, `${triple} .`);
}

function writeData(quads: ModelQuad[], blankPrefix: string): string {
  return quads
    .map((quad) =>
      inGraph(quad.graph, `${writeTriple(quad, { blankPrefix })} .`),
    )
    .join(" ");
}

/** writeUpdateStep writes one operation of an update request; index scopes its blank nodes. */
export function writeUpdateStep(step: UpdateStep, index: number): string {
  switch (step.step) {
    case "insertData":
      return `INSERT DATA { ${writeData(step.quads, `s${index}x`)} }`;
    case "deleteData":
      return `DELETE DATA { ${writeData(step.quads, "")} }`;
    case "deleteWhere":
      return `DELETE WHERE { ${writePattern(step.pattern)} }`;
    case "move": {
      const from = writePattern({ graph: step.graph, predicate: step.from });
      const to = writePattern({ graph: step.graph, predicate: step.to });
      return `DELETE { ${from} } INSERT { ${to} } WHERE { ${from} }`;
    }
    case "copyGraph":
      return `INSERT { ${writePattern({ graph: step.to })} } WHERE { ${writePattern({ graph: step.from })} }`;
    case "clear": {
      const { target } = step;
      if (typeof target !== "string")
        return `CLEAR SILENT GRAPH ${writeTerm(target)}`;
      return `CLEAR SILENT ${target.toUpperCase()}`;
    }
  }
}

/** writeUpdate writes a whole update request, one operation per line. */
export function writeUpdate(steps: UpdateStep[]): string {
  return steps.map(writeUpdateStep).join(" ;\n");
}

/** writeQuery writes the read checked after an operation. */
export function writeQuery(query: ModelQuery): string {
  const where = `WHERE { ${writePattern(query.pattern)} }`;
  switch (query.shape) {
    case "ask":
      return `ASK ${where}`;
    case "count":
      return `SELECT (COUNT(*) AS ?n) ${where}`;
    case "select":
      return `SELECT * ${where}`;
    case "terms":
      return (
        'SELECT ?o (IF(isBLANK(?o), "_", STR(?o)) AS ?str) (LANG(?o) AS ?lang) (DATATYPE(?o) AS ?dt) ' +
        `(isBlank(?s) AS ?blank) (isTRIPLE(?o) AS ?triple) ${where}`
      );
  }
}
