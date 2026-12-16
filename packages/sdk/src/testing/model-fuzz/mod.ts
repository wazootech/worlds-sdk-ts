/**
 * The @wazootech/worlds-sdk/testing/model-fuzz subpath is a model-based random
 * test for durable backends, built on fast-check. It generates random sequences of imports,
 * exports, round trips and SPARQL updates over awkward terms, runs each on the
 * backend and on the in-memory reference, and after every step compares the
 * stored quads with a trusted model and a random query with the reference.
 *
 * A backend that commits through the shared hashing path (`prepareCommit`,
 * `hashQuads`) cannot store RDF 1.2 triple terms yet
 * (wazootech/worlds-sdk-ts#331), so run it with
 * `features: { tripleTerms: false }` until that is fixed.
 *
 * Run a few hundred seeded cases in CI with `runModelFuzz`, and long runs
 * locally with a fresh seed. A failure prints the shrunk sequence, the seed and
 * the path that replay it.
 */
export * from "./run-model-fuzz.ts";
export * from "./model-fuzz-property.ts";
export { ModelFuzzFailure, newModelFuzzStats } from "./check-steps.ts";
export type { ModelFuzzSide, ModelFuzzStats } from "./check-steps.ts";
export type { ModelFeatures } from "./vocabulary-arbitrary.ts";
export type * from "./model-types.ts";
