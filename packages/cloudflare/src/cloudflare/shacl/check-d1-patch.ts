import type * as rdfjs from "@rdfjs/types";
import {
  filterQuads,
  isReplaceImportCommit,
  type Patch,
  type TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  readWorldVersion,
  type WorldCondition,
} from "@/cloudflare/commit/world-version.ts";
import type { D1DerivedChanges } from "@/cloudflare/commit/d1-derived-changes.ts";
import type { D1QuadStoreOptions } from "@/cloudflare/quad-store/d1-quad-store.ts";
import { quadKey } from "@/cloudflare/quad-key.ts";
import {
  createD1ShaclSource,
  MAX_SHAPE_QUADS,
  readShapes,
} from "./create-d1-shacl-source.ts";
import { SHAPES_GRAPHS } from "./shapes-graph.ts";
import type { ShaclViolation } from "@wazootech/worlds-sdk/shacl";

/** ShaclCheck is what a commit's SHACL check found, when the commit may go ahead. */
export interface ShaclCheck {
  /** condition is what must still be true when the commit is written. */
  condition?: WorldCondition;

  /** warnings are the commit's new results at `sh:Warning` or `sh:Info`. */
  warnings: ShaclViolation[];
}

/**
 * checkD1Patch rejects when a commit would add violations of the world's SHACL
 * shapes, counting the inferred quads it adds and removes. Call it before
 * anything is written. A world without shapes costs one indexed read, and never
 * loads the validator.
 *
 * It returns what must still be true when the commit is written for the check to
 * count, and the warnings the commit adds. A replace import relies on nothing
 * that is stored.
 */
export async function checkD1Patch(
  patch: Patch,
  context: TransactionContext | undefined,
  options: D1QuadStoreOptions,
  derived?: D1DerivedChanges,
): Promise<ShaclCheck> {
  if (options.shacl?.enabled === false) return { warnings: [] };
  const matches = filterQuads(options);
  const insertions = patch.insertions.filter(matches);
  const deletions = patch.deletions.filter(matches);
  const sourceOptions = {
    connection: options.connection,
    worldId: options.worldId,
    inferenceEnabled: options.inference?.enabled === true,
  };
  const source = createD1ShaclSource(sourceOptions);
  const replacing = isReplaceImportCommit(context);
  const addsShapes = insertions.some(isShape);
  // A world without shapes has no version to read with them.
  const before =
    addsShapes && !replacing
      ? await readWorldVersion(options.connection, options)
      : undefined;
  const { shapes, version = before } = replacing
    ? { shapes: [] }
    : await readShapes(sourceOptions);
  if (shapes.length === 0 && !addsShapes) {
    return { condition: replacing ? undefined : "no shapes", warnings: [] };
  }

  const { InvalidShapesError, validateWrite } =
    await import("@wazootech/worlds-sdk/shacl");
  if (countShapesAfter(shapes, insertions, deletions) > MAX_SHAPE_QUADS) {
    throw new InvalidShapesError([
      `A world can have at most ${MAX_SHAPE_QUADS} quads of shapes.`,
    ]);
  }
  const { warnings } = await validateWrite({
    patch: {
      // What is inferred from the shapes themselves isn't a shape.
      insertions: [
        ...insertions,
        ...(derived?.added ?? []).filter((quad) => !isShape(quad)),
      ],
      deletions: [
        ...deletions,
        ...(derived?.removed ?? []).filter((quad) => !isShape(quad)),
      ],
    },
    context,
    source: { ...source, shapes: () => Promise.resolve(shapes) },
    maxCheckedFacts: options.shacl?.maxCheckedFacts,
  });
  return {
    condition: version === undefined ? undefined : { version },
    warnings,
  };
}

function isShape(quad: rdfjs.Quad): boolean {
  return SHAPES_GRAPHS.includes(quad.graph.value);
}

function countShapesAfter(
  stored: rdfjs.Quad[],
  insertions: rdfjs.Quad[],
  deletions: rdfjs.Quad[],
): number {
  const keys = new Set(stored.map(quadKey));
  for (const quad of deletions) keys.delete(quadKey(quad));
  for (const quad of insertions) if (isShape(quad)) keys.add(quadKey(quad));
  return keys.size;
}
