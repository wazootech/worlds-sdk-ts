import { keyOf, normalizeQuad, quadKey } from "./normalize-quad.ts";
import { documentText } from "./write-term.ts";
import type {
  ModelObject,
  ModelOperation,
  ModelPattern,
  ModelQuad,
  UpdateStep,
} from "./model-types.ts";

/** ModelOutcome is what the model expects of an operation on every backend. */
export type ModelOutcome = "ok" | "error";

/** relabel gives a quad's blank nodes labels in a fresh scope. */
export function relabel(quad: ModelQuad, scope: string): ModelQuad {
  const fresh = <T extends ModelObject>(term: T): T =>
    term.kind === "blank" ? { ...term, label: `${scope}.${term.label}` } : term;
  return { ...quad, subject: fresh(quad.subject), object: fresh(quad.object) };
}

/** matches is true when a quad fits a triple pattern. */
export function matches(quad: ModelQuad, pattern: ModelPattern): boolean {
  const { graph } = pattern;
  if (
    graph === undefined
      ? quad.graph !== undefined
      : graph === "named"
        ? quad.graph === undefined
        : keyOf(graph) !== keyOf(quad.graph)
  ) {
    return false;
  }
  const same = (want: ModelObject | undefined, got: ModelObject) =>
    want === undefined ||
    keyOf(normalizeQuad({ ...quad, object: want }).object) === keyOf(got);
  const normal = normalizeQuad(quad);
  return (
    same(pattern.subject, normal.subject) &&
    same(pattern.predicate, normal.predicate) &&
    same(pattern.object, normal.object)
  );
}

/**
 * ModelState is the trusted model: a set of quads, changed by each operation
 * the way the RDF and SPARQL 1.1 Update specifications say. Blank nodes in a
 * serialized document are the same for the same text and fresh for any other
 * text, those of an INSERT DATA are fresh per operation, and those passed as
 * RDF/JS quads keep their labels.
 */
export class ModelState {
  private readonly quads = new Map<string, ModelQuad>();

  /** all returns every quad the model holds. */
  all(): ModelQuad[] {
    return [...this.quads.values()];
  }

  private add(quad: ModelQuad): void {
    this.quads.set(quadKey(quad), quad);
  }

  private remove(quad: ModelQuad): void {
    this.quads.delete(quadKey(quad));
  }

  private select(pattern: ModelPattern): ModelQuad[] {
    return this.all().filter((quad) => matches(quad, pattern));
  }

  /** apply changes the model by one operation; index scopes its blank nodes. */
  apply(operation: ModelOperation, index: number): ModelOutcome {
    switch (operation.op) {
      case "importQuads":
      case "importText": {
        if (operation.mode === "replace") this.quads.clear();
        // Labels come from the document text, so the same text adds nothing new.
        const scope =
          operation.op === "importText" ? documentText(operation) : undefined;
        operation.quads.forEach((quad) =>
          this.add(scope === undefined ? quad : relabel(quad, scope)),
        );
        return "ok";
      }
      case "update":
        operation.steps.forEach((step, i) =>
          this.applyStep(step, `u${index}.${i}`),
        );
        return "ok";
      case "roundTrip": {
        if (operation.format === "quads") return "ok";
        if (
          operation.format === "application/n-triples" &&
          this.all().some((quad) => quad.graph)
        ) {
          return "error";
        }
        const quads = this.all();
        this.quads.clear();
        quads.forEach((quad) => this.add(relabel(quad, `r${index}`)));
        return "ok";
      }
    }
  }

  private applyStep(step: UpdateStep, scope: string): void {
    switch (step.step) {
      case "insertData":
        step.quads.forEach((quad) => this.add(relabel(quad, scope)));
        return;
      case "deleteData":
        step.quads.forEach((quad) => this.remove(quad));
        return;
      case "deleteWhere":
        this.select(step.pattern).forEach((quad) => this.remove(quad));
        return;
      case "move": {
        const found = this.select({ graph: step.graph, predicate: step.from });
        found.forEach((quad) => this.remove(quad));
        found.forEach((quad) => this.add({ ...quad, predicate: step.to }));
        return;
      }
      case "copyGraph":
        this.select({ graph: step.from }).forEach(
          ({ graph: _graph, ...quad }) =>
            this.add(step.to ? { ...quad, graph: step.to } : quad),
        );
        return;
      case "clear": {
        const { target } = step;
        const graph =
          target === "default" ? undefined : target === "all" ? null : target;
        const doomed = graph === null ? this.all() : this.select({ graph });
        doomed.forEach((quad) => this.remove(quad));
      }
    }
  }
}
