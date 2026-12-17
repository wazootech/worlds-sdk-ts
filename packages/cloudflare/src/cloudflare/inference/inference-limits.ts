import type { InferenceOptions } from "@/cloudflare/d1-client-base-options.ts";

/** InferenceLimits bound what reasoning over one world may use. */
export type InferenceLimits = Required<
  Omit<InferenceOptions, "enabled" | "graphs">
>;

/** DEFAULT_INFERENCE_LIMITS fit a Worker's memory with room for other requests. */
export const DEFAULT_INFERENCE_LIMITS: InferenceLimits = {
  maxAssertedQuads: 8_000,
  maxAssertedBytes: 2_000_000,
  maxDerivedQuads: 45_000,
  maxDerivedSize: 3_000_000,
  maxWork: 4_000_000,
};

/** resolveInferenceLimits fills in the defaults for the limits that are not set. */
export function resolveInferenceLimits(
  options: Partial<InferenceLimits> = {},
): InferenceLimits {
  const defaults = DEFAULT_INFERENCE_LIMITS;
  return {
    maxAssertedQuads: options.maxAssertedQuads ?? defaults.maxAssertedQuads,
    maxAssertedBytes: options.maxAssertedBytes ?? defaults.maxAssertedBytes,
    maxDerivedQuads: options.maxDerivedQuads ?? defaults.maxDerivedQuads,
    maxDerivedSize: options.maxDerivedSize ?? defaults.maxDerivedSize,
    maxWork: options.maxWork ?? defaults.maxWork,
  };
}

const REASONS: Record<keyof InferenceLimits, string> = {
  maxAssertedQuads: "asserted quads to reason over",
  maxAssertedBytes: "bytes of asserted quads to reason over",
  maxDerivedQuads: "inferred quads",
  maxDerivedSize: "characters of inferred quads",
  maxWork: "steps of reasoning",
};

/** InferenceSizeGuardError is thrown, before any write, when a world is too big to reason over. */
export class InferenceSizeGuardError extends Error {
  public constructor(
    /** assertedQuads is how many asserted quads the world would have. */
    public readonly assertedQuads: number,
    public readonly maxAssertedQuads: number,
    /** limit is the option that was reached. */
    public readonly limit: keyof InferenceLimits = "maxAssertedQuads",
    /** maximum is the value of that option. */
    public readonly maximum: number = maxAssertedQuads,
  ) {
    super(
      `inference size guard: more than ${maximum} ${REASONS[limit]} needed (${limit}), ` +
        `with ${assertedQuads} asserted quads. Every write reasons over the whole world. ` +
        `Nothing was written. Write less at once, or make the world smaller: turn ` +
        `inference off for it, delete what it doesn't need, turn inference on again, ` +
        `and infer over what it holds.`,
    );
    this.name = "InferenceSizeGuardError";
  }
}
