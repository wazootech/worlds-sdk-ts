import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import process from "node:process";
import { toMutate, type ChangedLines } from "./ranges.ts";

/** CommandRunner is Stryker's `commandRunner` option. */
interface CommandRunner {
  command: string;
}

/** StrykerConfig is the part of stryker.config.json this script reads or sets. */
export interface StrykerConfig {
  mutate: string[];
  commandRunner: CommandRunner;
  [option: string]: unknown;
}

/** RunPlan is one Stryker run's settings on top of the repository's config. */
export interface RunPlan {
  changed: ChangedLines;
  /** Test files to pass to the test command; empty runs the normal command. */
  tests: string[];
  /** The folder for this run's config and JSON report. */
  out: string;
  /** Stop after the first test run, which is enough to count the mutants. */
  dryRunOnly?: boolean;
}

/** incrementalFile keeps earlier results between pushes; the workflow caches it. */
export const incrementalFile = "reports/stryker-incremental.json";

/**
 * testCommand adds the test files to the repository's own command, keeping its
 * flags. Bun reads an argument as a path, not a name filter, when it starts with `./`.
 */
export function testCommand(command: string, tests: string[]): string {
  return [command, ...tests.map((test) => `./${test}`)].join(" ");
}

/** runConfig builds the config for one run from the repository's config. */
export function runConfig(base: StrykerConfig, plan: RunPlan): StrykerConfig {
  const { $schema: _schema, ...rest } = base;
  return {
    ...rest,
    mutate: toMutate(plan.changed),
    commandRunner: {
      command: testCommand(base.commandRunner.command, plan.tests),
    },
    incremental: !plan.dryRunOnly,
    incrementalFile,
    dryRunOnly: plan.dryRunOnly ?? false,
    reporters: plan.dryRunOnly ? [] : ["clear-text", "progress", "json"],
    jsonReporter: { fileName: posix.join(plan.out, "mutation.json") },
  };
}

/** RunResult is a finished Stryker run's log and time. */
export interface RunResult {
  output: string;
  seconds: number;
}

/**
 * runStryker writes the run's config and runs Stryker, echoing a real run's log
 * as it goes. It rejects if Stryker fails; survivors are not a failure.
 */
export async function runStryker(
  cwd: string,
  base: StrykerConfig,
  plan: RunPlan,
): Promise<RunResult> {
  const name = plan.dryRunOnly ? "count.config.json" : "stryker.config.json";
  const file = join(plan.out, name);
  writeFileSync(
    join(cwd, file),
    JSON.stringify(runConfig(base, plan), null, 2),
  );
  const started = performance.now();
  const child = spawn("bun", ["x", "stryker", "run", file], {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
    if (!plan.dryRunOnly) process.stdout.write(chunk);
  });
  const [code] = (await once(child, "close")) as [number | null];
  const seconds = (performance.now() - started) / 1000;
  if (code !== 0)
    throw new Error(`Stryker failed (exit ${code}):
${output}`);
  return { output, seconds };
}

/** countMutants reads the mutant count Stryker logs once it has instrumented the code. */
export function countMutants(output: string): number | undefined {
  const match = /with (\d+) mutant\(s\)/.exec(output);
  return match ? Number(match[1]) : undefined;
}

/** countReused reads how many earlier results Stryker's incremental mode reused. */
export function countReused(output: string): number | undefined {
  const match = /(\d+) of \d+ mutant result\(s\) are reused/.exec(output);
  return match ? Number(match[1]) : undefined;
}
