import fc from "fast-check";
import type { TermArbitraries } from "./term-arbitraries.ts";
import { updateStepArbitrary } from "./update-step-arbitrary.ts";
import type {
  ModelOperation,
  ModelQuad,
  ModelQuery,
  ModelStep,
  SerializedFormat,
  UpdateStep,
} from "./model-types.ts";

/** ImportTextFields is what the importText generator draws. */
interface ImportTextFields {
  mode: "merge" | "replace";
  format: SerializedFormat;
  quads: ModelQuad[];
  escape: boolean;
}

/** withoutGraphsForTriples keeps N-Triples documents in the default graph, which is all N-Triples can say. */
function withoutGraphsForTriples(fields: ImportTextFields): ModelOperation {
  const quads =
    fields.format === "application/n-triples"
      ? fields.quads.map(({ graph: _graph, ...quad }) => quad)
      : fields.quads;
  return { op: "importText", ...fields, quads };
}

/** operationArbitrary draws one call on the WorldsSdk. */
export function operationArbitrary(
  terms: TermArbitraries,
): fc.Arbitrary<ModelOperation> {
  const mode = fc.constantFrom<"merge" | "replace">(
    "merge",
    "merge",
    "replace",
  );
  const format = fc.constantFrom<SerializedFormat>(
    "application/n-quads",
    "application/n-triples",
    "text/turtle",
  );
  const importText = fc.record({
    mode,
    format,
    quads: terms.quads(true),
    escape: fc.boolean(),
  });
  // The lost-delete shape all five backends once had: INSERT DATA {X} ; DELETE DATA {X}.
  const insertThenDelete = terms.quads(false).map((quads): UpdateStep[] => [
    { step: "insertData", quads },
    { step: "deleteData", quads },
  ]);
  const updateSteps = fc.array(updateStepArbitrary(terms), {
    minLength: 1,
    maxLength: 3,
  });
  const operation = <T>(weight: number, arbitrary: fc.Arbitrary<T>) => ({
    weight,
    arbitrary,
  });
  return fc.oneof(
    operation(
      2,
      fc
        .record({ mode, quads: terms.quads(true) })
        .map((fields): ModelOperation => ({ op: "importQuads", ...fields })),
    ),
    operation(2, importText.map(withoutGraphsForTriples)),
    operation(
      5,
      updateSteps.map((steps): ModelOperation => ({ op: "update", steps })),
    ),
    operation(
      1,
      insertThenDelete.map((steps): ModelOperation => ({
        op: "update",
        steps,
      })),
    ),
    operation(
      1,
      fc
        .oneof(format, fc.constant("quads" as const))
        .map((target): ModelOperation => ({ op: "roundTrip", format: target })),
    ),
  );
}

/** queryArbitrary draws the read checked after an operation. */
export function queryArbitrary(
  terms: TermArbitraries,
): fc.Arbitrary<ModelQuery> {
  const shape = fc.constantFrom(
    "select",
    "count",
    "ask",
    "terms",
  ) as fc.Arbitrary<ModelQuery["shape"]>;
  return fc.record({ pattern: terms.pattern(), shape });
}

/** stepsArbitrary draws a sequence of operations, each followed by a query. */
export function stepsArbitrary(
  terms: TermArbitraries,
  maxSteps: number,
): fc.Arbitrary<ModelStep[]> {
  const step = fc.record({
    operation: operationArbitrary(terms),
    query: queryArbitrary(terms),
  });
  return fc.array(step, { minLength: 1, maxLength: maxSteps });
}
