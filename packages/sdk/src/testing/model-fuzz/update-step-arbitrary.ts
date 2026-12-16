import fc from "fast-check";
import type { TermArbitraries } from "./term-arbitraries.ts";
import type { UpdateStep } from "./model-types.ts";

/** updateStepArbitrary draws one operation of a SPARQL update request. */
export function updateStepArbitrary(
  terms: TermArbitraries,
): fc.Arbitrary<UpdateStep> {
  const target = fc.oneof(
    fc.constantFrom("default" as const, "named" as const, "all" as const),
    terms.graph(),
  );
  const move = fc.record(
    { graph: terms.graph(), from: terms.predicate(), to: terms.predicate() },
    { requiredKeys: ["from", "to"] },
  );
  const copy = fc.record(
    { from: terms.graph(), to: terms.graph() },
    { requiredKeys: [] },
  );
  const step = <T>(weight: number, arbitrary: fc.Arbitrary<T>) => ({
    weight,
    arbitrary,
  });
  return fc.oneof(
    step(
      4,
      terms
        .quads(true)
        .map((quads): UpdateStep => ({ step: "insertData", quads })),
    ),
    step(
      4,
      terms
        .quads(false)
        .map((quads): UpdateStep => ({ step: "deleteData", quads })),
    ),
    step(
      2,
      terms
        .pattern()
        .map((pattern): UpdateStep => ({ step: "deleteWhere", pattern })),
    ),
    step(
      1,
      move.map((fields): UpdateStep => ({ step: "move", ...fields })),
    ),
    step(
      1,
      copy.map((fields): UpdateStep => ({ step: "copyGraph", ...fields })),
    ),
    step(
      1,
      target.map((graph): UpdateStep => ({ step: "clear", target: graph })),
    ),
  );
}
