import fc from "fast-check";
import type { WorldsSdkInterface } from "@/client/client.ts";
import { createMemoryWorldsSdk } from "@/memory/create-memory-sdk.ts";
import type { WorldsSdkFactory } from "../parity-types.ts";
import {
  checkSteps,
  type ModelFuzzStats,
  newModelFuzzStats,
} from "./check-steps.ts";
import { stepsArbitrary } from "./operation-arbitrary.ts";
import { TermArbitraries } from "./term-arbitraries.ts";
import {
  type ModelFeatures,
  vocabularyArbitrary,
} from "./vocabulary-arbitrary.ts";
import type { ModelStep } from "./model-types.ts";

/** ModelFuzzExclusion names a known difference a backend does not test. */
export interface ModelFuzzExclusion {
  /** reason says why the difference is intended, or links the issue tracking it. */
  reason: string;
  /** matches is true for a sequence that shows the difference. */
  matches(steps: ModelStep[]): boolean;
}

/** ModelFuzzOptions configures the model-based comparison of one backend. */
export interface ModelFuzzOptions {
  /** candidate builds a fresh, empty backend for each case. */
  candidate: WorldsSdkFactory;
  /**
   * reference builds the known-good store each case also runs on, for query
   * answers. Defaults to `createMemoryWorldsSdk`, the parity suite's reference.
   */
  reference?: WorldsSdkFactory;
  /** release frees a candidate after its case, such as closing a database. */
  release?: (sdk: WorldsSdkInterface) => Promise<void> | void;
  /** features switches off term kinds the backend declares unsupported. */
  features?: ModelFeatures;
  /** maxSteps caps the operations in one sequence (default 6). */
  maxSteps?: number;
  /** exclusions skip cases that show a known difference, each with a reason. */
  exclusions?: ModelFuzzExclusion[];
}

/** modelSteps is the generator of operation sequences. */
export function modelSteps(
  features: ModelFeatures = {},
  maxSteps = 6,
): fc.Arbitrary<ModelStep[]> {
  return vocabularyArbitrary(features).chain((vocabulary) =>
    stepsArbitrary(new TermArbitraries({ vocabulary, features }), maxSteps),
  );
}

/**
 * modelFuzzProperty asserts that a backend, after every operation of a random
 * sequence, stores exactly the quads the model expects and answers a random
 * query as the reference does.
 */
export function modelFuzzProperty(
  options: ModelFuzzOptions,
  stats: ModelFuzzStats = newModelFuzzStats(),
) {
  const createReference = options.reference ?? createMemoryWorldsSdk;
  return fc.asyncProperty(
    modelSteps(options.features, options.maxSteps),
    async (steps) => {
      stats.cases++;
      const exclusion = options.exclusions?.find((rule) => rule.matches(steps));
      if (exclusion) {
        const { reason } = exclusion;
        stats.excluded.set(reason, (stats.excluded.get(reason) ?? 0) + 1);
        return;
      }
      const candidate = await options.candidate();
      try {
        await checkSteps(
          steps,
          { candidate, reference: await createReference() },
          stats,
        );
      } finally {
        await options.release?.(candidate);
      }
    },
  );
}
