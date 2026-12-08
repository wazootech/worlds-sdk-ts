import fc from "fast-check";
import {
  ModelFuzzFailure,
  type ModelFuzzSide,
  type ModelFuzzStats,
  newModelFuzzStats,
} from "./check-steps.ts";
import {
  modelFuzzProperty,
  type ModelFuzzOptions,
} from "./model-fuzz-property.ts";

/** ModelFuzzRunOptions sets the size and seed of one run. */
export interface ModelFuzzRunOptions extends ModelFuzzOptions {
  /** runs is how many sequences to try (default 200). */
  runs?: number;
  /** seed replays a run; random when absent. */
  seed?: number;
  /** path replays one counterexample, as printed by a failed run. */
  path?: string;
}

/** ModelFuzzCounterexample is the shrunk failure of a run. */
export interface ModelFuzzCounterexample {
  /** side is who disagreed, or undefined when the run threw something else. */
  side?: ModelFuzzSide;
  message: string;
  /** path, with the seed, replays exactly this counterexample. */
  path: string;
  shrinks: number;
}

/** ModelFuzzReport is the outcome of one run. */
export interface ModelFuzzReport {
  ok: boolean;
  seed: number;
  runs: number;
  seconds: number;
  stats: ModelFuzzStats;
  failure?: ModelFuzzCounterexample;
}

/** runModelFuzz runs the model-based comparison and reports the shrunk counterexample, if any. */
export async function runModelFuzz(
  options: ModelFuzzRunOptions,
): Promise<ModelFuzzReport> {
  const seed = options.seed ?? Math.floor(Math.random() * 2 ** 31);
  const stats = newModelFuzzStats();
  const started = performance.now();
  const details = await fc.check(modelFuzzProperty(options, stats), {
    seed,
    numRuns: options.runs ?? 200,
    path: options.path,
    endOnFailure: false,
  });
  const seconds = (performance.now() - started) / 1000;
  const report: ModelFuzzReport = {
    ok: !details.failed,
    seed,
    runs: details.numRuns,
    seconds,
    stats,
  };
  if (details.failed) {
    const error = details.errorInstance;
    report.failure = {
      side: error instanceof ModelFuzzFailure ? error.side : undefined,
      message: error instanceof Error ? error.message : String(error),
      path: details.counterexamplePath ?? "",
      shrinks: details.numShrinks,
    };
  }
  return report;
}

/** formatModelFuzzReport renders a report for a terminal or a test failure. */
export function formatModelFuzzReport(report: ModelFuzzReport): string {
  const { stats } = report;
  const lines = [
    `seed ${report.seed}: ${report.runs} runs in ${report.seconds.toFixed(1)}s, ` +
      `${stats.steps} steps, ${stats.expectedErrors} expected errors, ${stats.queryErrors} queries refused by both`,
  ];
  for (const [reason, count] of stats.excluded) {
    lines.push(`  excluded ${count}: ${reason}`);
  }
  if (report.failure) {
    const { failure } = report;
    lines.push(
      `FAILED (${failure.side ?? "error"}) after ${failure.shrinks} shrinks`,
      `replay: seed ${report.seed}, path "${failure.path}"`,
      failure.message,
    );
  }
  return lines.join("\n");
}
