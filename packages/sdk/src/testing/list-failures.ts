import type { ParityReport } from "./parity-types.ts";

/**
 * listFailures lists a suite report's failures as `case name: failure` lines.
 * An empty list is a pass.
 */
export function listFailures(report: ParityReport): string[] {
  return report.results.flatMap((result) =>
    result.failures.map((failure) => `${result.name}: ${failure}`),
  );
}
