import type * as rdfjs from "@rdfjs/types";
import type { Patch, TransactionContext } from "@/client/quad-store/mod.ts";
import { isReplaceImportCommit } from "@/client/quad-store/mod.ts";
import { findAffectedNodes } from "./affected-nodes.ts";
import { compileShapes } from "./compile-shapes.ts";
import { isData, LoadedFacts, quadKey } from "./loaded-facts.ts";
import { ShaclViolationError } from "./shacl-errors.ts";
import type { ShaclSource } from "./shacl-source.ts";
import type { ShapeTarget } from "./shape-target.ts";
import { ShapeValidator } from "./shape-validator.ts";
import type { FoundViolation } from "./shape-validator.ts";
import type { ShaclViolation } from "./shacl-errors.ts";

/** DEFAULT_MAX_CHECKED_FACTS is how many stored quads one check may read by default. */
export const DEFAULT_MAX_CHECKED_FACTS = 50_000;

/** ValidateWriteRequest describes a write that hasn't happened yet. */
export interface ValidateWriteRequest {
  /** patch is what the write adds and removes. */
  patch: Patch;

  /** context says whether the write replaces everything that is stored. */
  context?: TransactionContext;

  /** source reads the world as it is before the write. */
  source: ShaclSource;

  /** maxCheckedFacts is how many stored quads the check may read. */
  maxCheckedFacts?: number;
}

/** ValidateWriteResult is what a write that may go ahead still has to say. */
export interface ValidateWriteResult {
  /**
   * warnings are the new results of shapes whose `sh:severity` isn't
   * `sh:Violation`, such as `sh:Warning` or `sh:Info`. They don't block the write.
   */
  warnings: ShaclViolation[];
}

/**
 * validateWrite rejects when a write would add new violations of the world's own
 * shapes, which are the quads in {@link SHAPES_GRAPHS}. Call it before writing.
 *
 * It checks only the nodes the write can affect, and reads only the facts those
 * checks look at. A violation is new when the checked node didn't have it before, so
 * shapes can be added to a world whose data breaks them. Linking another node to
 * one that is broken gives the linking node a new violation. New results of
 * other severities don't block the write; it resolves with them.
 *
 * A world without shapes costs one read. A change to the class tree
 * (`rdfs:subClassOf`) is treated like a change to the shapes: it applies to later
 * writes and doesn't check existing nodes.
 *
 * @throws {ShaclViolationError} when the write adds violations.
 * @throws {InvalidShapesError} when the shapes themselves can't be used.
 * @throws {ShaclLimitError} when the check would read too much.
 */
export async function validateWrite(
  request: ValidateWriteRequest,
): Promise<ValidateWriteResult> {
  const { patch, source } = request;
  const replacing = isReplaceImportCommit(request.context);
  const shapeQuads = await shapesAfter(patch, replacing, source);
  if (shapeQuads.length === 0) return { warnings: [] };

  const shapes = compileShapes(shapeQuads);
  const changed = [...patch.insertions, ...patch.deletions].filter(isData);
  if (changed.length === 0 || shapes.targets.length === 0) {
    return { warnings: [] };
  }

  const facts = new LoadedFacts({
    source,
    patch,
    replacing,
    predicates: predicatesOf(shapes.targets),
    limit: request.maxCheckedFacts ?? DEFAULT_MAX_CHECKED_FACTS,
  });
  const affected = await facts.settle(() =>
    findAffectedNodes(changed, shapes.targets, facts.after),
  );
  const validator = new ShapeValidator(shapes.graph);
  const found = await facts.settle(() =>
    affected.flatMap(({ node, target }) => {
      const now = validator.validate(node, target.shape, facts.after);
      if (now.length === 0 || !facts.before.isTarget(node, target)) return now;
      const old = new Set(
        validator
          .validate(node, target.shape, facts.before)
          .map((found) => found.key),
      );
      return now.filter((found) => !old.has(found.key));
    }),
  );
  const violations = distinct(found.filter((item) => !item.violation.severity));
  if (violations.length > 0) throw new ShaclViolationError(violations);
  return {
    warnings: distinct(found.filter((item) => item.violation.severity)),
  };
}

/** distinct drops results found more than once, through more than one target. */
function distinct(found: FoundViolation[]): ShaclViolation[] {
  const unique = new Map(found.map((item) => [item.key, item.violation]));
  return [...unique.values()];
}

/** shapesAfter is the shapes graph as the write would leave it. */
async function shapesAfter(
  patch: Patch,
  replacing: boolean,
  source: ShaclSource,
): Promise<rdfjs.Quad[]> {
  const added = patch.insertions.filter((quad) => !isData(quad));
  if (replacing) return added;
  const removed = new Set(patch.deletions.map(quadKey));
  const stored = await source.shapes();
  return [...stored.filter((quad) => !removed.has(quadKey(quad))), ...added];
}

/**
 * predicatesOf lists the properties a check may read; undefined means all of them.
 * The steps that lead to a read are reads themselves, so they are in the list too.
 */
function predicatesOf(targets: ShapeTarget[]): string[] | undefined {
  const names = new Set<string>();
  for (const read of targets.flatMap((target) => target.reads)) {
    if (read.predicate === undefined) return undefined;
    names.add(read.predicate);
  }
  return [...names];
}
