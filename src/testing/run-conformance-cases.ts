import type { ParityCaseResult, ParityReport } from "./parity-types.ts";

/** ConformanceCaseContext adds failure and skip reporting to a suite's options. */
export type ConformanceCaseContext<Options> = Options & {
  /** fail records a failed expectation. */
  fail: (message: string) => void;
  /** skip records that the case could not run, with the reason; the report notes it. */
  skip: (note: string) => void;
};

/** ConformanceCase is one named case of a suite. */
export type ConformanceCase<Options> = [
  name: string,
  run: (ctx: ConformanceCaseContext<Options>) => Promise<void>,
];

/**
 * runConformanceCases runs each case with its own failure list. A case that
 * only skipped is left out of `results` and noted; one that throws fails.
 */
export async function runConformanceCases<Options extends object>(
  cases: ReadonlyArray<ConformanceCase<Options>>,
  options: Options,
): Promise<ParityReport> {
  const results: ParityCaseResult[] = [];
  const notes: string[] = [];
  for (const [name, run] of cases) {
    const failures: string[] = [];
    const skipped: string[] = [];
    try {
      await run({
        ...options,
        fail: (message) => failures.push(message),
        skip: (note) => skipped.push(note),
      });
    } catch (error) {
      failures.push(
        `threw unexpectedly: ${(error as Error)?.message ?? error}`,
      );
    }
    if (skipped.length > 0 && failures.length === 0) {
      notes.push(...skipped.map((note) => `${name}: ${note}`));
      continue;
    }
    results.push({ name, ok: failures.length === 0, failures });
  }
  return {
    ok: results.every((result) => result.ok),
    results,
    ...(notes.length && { notes }),
  };
}
