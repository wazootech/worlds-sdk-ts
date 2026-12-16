import type * as rdfjs from "@rdfjs/types";
import SHACLValidator from "rdf-validate-shacl";
import type { ShaclViolation } from "./shacl-errors.ts";
import { compilePattern } from "./safe-pattern.ts";
import type { ShapeGraph } from "./shape-graph.ts";
import { expandPath, formatPath } from "./shape-path.ts";
import { termKey, TripleIndex } from "./triple-index.ts";
import { SH } from "./vocabulary.ts";
import type { WorldState } from "./world-state.ts";

/** FoundViolation is a violation with a key that is the same before and after a write. */
export interface FoundViolation {
  key: string;
  violation: ShaclViolation;
}

type Engine = SHACLValidator["validationEngine"];
type Check = (
  context: SHACLValidator,
  focusNode: rdfjs.Term,
  valueNode: rdfjs.Term,
  constraint: { getParameterValue(name: rdfjs.Term): rdfjs.Term | undefined },
) => boolean;

/** ShapeValidator checks single nodes against a world's shapes with `rdf-validate-shacl`. */
export class ShapeValidator {
  private readonly validator: SHACLValidator;

  public constructor(private readonly shapes: ShapeGraph) {
    // By default the validator passes a node it has already checked 50 times, so
    // the 51st link to a broken node would be accepted. Shapes that refer to
    // themselves are refused, so checking without that limit still ends.
    const options = { factory: createFactory(), maxNodeChecks: 0 };
    this.validator = new SHACLValidator(shapes.index, options);
  }

  /** validate lists the results of one node, of every severity, in one state of the world. */
  public validate(
    focusNode: rdfjs.Term,
    shape: rdfjs.Term,
    state: WorldState,
  ): FoundViolation[] {
    const { validator } = this;
    const engine: Engine = validator.validationEngine.clone();
    validator.validationEngine = engine;
    validator.$data = validator.factory.clownface({ dataset: state });
    validator.nodeConformsToShape(focusNode, shape, engine);
    return engine.getReport().results.map((result) => this.describe(result));
  }

  private describe(
    result: ReturnType<Engine["getReport"]>["results"][number],
  ): FoundViolation {
    const { focusNode, sourceShape, path, value } = result;
    const component = result.sourceConstraintComponent?.value ?? "";
    const parts = [focusNode, sourceShape, path, value];
    const constraint = component
      .slice(SH.length)
      .replace(/ConstraintComponent$/, "");
    // compileShapes allows only sh:Violation, sh:Warning and sh:Info.
    const severity = result.severity?.value.slice(SH.length);
    return {
      key: JSON.stringify([
        component,
        ...parts.map((term) => term && termKey(term)),
      ]),
      violation: {
        focusNode: label(focusNode),
        ...(path && { path: formatPath(expandPath(path, this.shapes)) }),
        ...(value && { value: label(value) }),
        constraint,
        ...(sourceShape?.termType === "NamedNode" && {
          shape: sourceShape.value,
        }),
        message: result.message[0]?.value ?? `Breaks sh:${constraint}`,
        ...((severity === "Warning" || severity === "Info") && { severity }),
      },
    };
  }
}

function label(term: rdfjs.Term | null): string {
  if (!term) return "";
  return term.termType === "BlankNode" ? `_:${term.value}` : term.value;
}

/** createFactory is the validator's own factory with three parts replaced. */
function createFactory(): SHACLValidator["factory"] {
  const base = new SHACLValidator(new TripleIndex()).factory;
  const factory: typeof base = Object.create(base);
  const replacements: Record<string, object> = {
    [`${SH}PatternConstraintComponent`]: {
      validate: createPatternCheck(),
      validationMessage: 'Value does not match pattern "{$pattern}"',
    },
    [`${SH}ClassConstraintComponent`]: {
      validate: checkClass,
      validationMessage: "Value does not have class {$class}",
    },
  };
  factory.dataset = (quads?: Iterable<rdfjs.Quad>) => new TripleIndex(quads);
  factory.termMap = (entries?: Iterable<[rdfjs.Term, unknown]>) =>
    base.termMap(
      [...(entries ?? [])].map(([term, value]) => [
        term,
        replacements[term.value] ?? value,
      ]),
    );
  return factory;
}

/** checkClass replaces a walk that never ends when two classes contain each other. */
const checkClass: Check = (context, _focusNode, valueNode, constraint) => {
  const state = context.$data.dataset as unknown as WorldState;
  const classTerm = constraint.getParameterValue(context.ns.sh.class);
  return classTerm !== undefined && state.isInstance(valueNode, classTerm);
};

/** createPatternCheck replaces JavaScript's pattern matching, which can hang. */
function createPatternCheck(): Check {
  const compiled = new Map<string, (text: string) => boolean>();
  return (context, _focusNode, valueNode, constraint) => {
    if (valueNode.termType === "BlankNode") return false;
    const { sh } = context.ns;
    const pattern = constraint.getParameterValue(sh.pattern)?.value ?? "";
    const flags = constraint.getParameterValue(sh.flags)?.value ?? "";
    const key = `${flags}/${pattern}`;
    const matches = compiled.get(key) ?? compilePattern(pattern, flags);
    compiled.set(key, matches);
    return matches(valueNode.value);
  };
}
