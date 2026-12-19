/**
 * The @wazootech/worlds-sdk/testing subpath is the shared parity harness for the
 * durable-backend family (per the shared parity/benchmark suite definition,
 * wazootech/workspace#72). It is a thin driver over the existing WorldsSdk seam —
 * no new interfaces, no new runtime surface — consumed by backend repos as a
 * devDependency in their phase-4 parity suites.
 *
 * - `parity-fixtures.ts` — the shared fixture corpus (multi-graph worlds,
 *   typed literals, RDF-star, chunk-boundary texts, empty world,
 *   replace-mode) as plain N-Quads data.
 * - `run-parity-suite.ts` — `runParitySuite`, comparing a candidate backend
 *   against a reference WorldsSdk on the corpus. Backend suites pin
 *   `createMemoryWorldsSdk` as the portable reference; `@wazootech/worlds-sqlite` is the
 *   durable source of truth for SQLite-family behavior.
 */
export * from "./parity-fixtures.ts";
export * from "./run-parity-suite.ts";
export * from "./run-commit-conformance.ts";
export type {
  CommitConformanceContract,
  CommitConformanceCreateOptions,
  CommitConformanceFactory,
  CommitConformanceSubject,
  CommitConformanceSuiteOptions,
} from "./commit-conformance-types.ts";
export * from "./run-provenance-conformance.ts";
export type {
  ProvenanceConformanceSubject,
  ProvenanceConformanceSuiteOptions,
} from "./provenance-conformance-types.ts";
export * from "./run-history-conformance.ts";
export type {
  HistoryConformanceSubject,
  HistoryConformanceSuiteOptions,
} from "./history-conformance-types.ts";
export * from "./check-concurrent-writers.ts";
export * from "./check-narrow-filters.ts";
export * from "./list-failures.ts";
