import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "../../../../scripts/run-tool.ts";

/** Files outside src/ that can change what a test run does; the lockfile is the workspace's. */
const inputs = [
  "../../bun.lock",
  "package.json",
  "stryker.config.json",
  "tsconfig.json",
];

/**
 * fingerprint hashes every tracked file in src/ except the mutated ones, plus the
 * files that set up the test run, using the blob ids Git already has.
 *
 * The command runner reports one test, "All tests", with no file, so Stryker's
 * incremental mode only notices changes inside the mutated files. A change to a
 * test, a fixture or any other source file can turn a survivor into a kill, so a
 * saved result is only safe to reuse while this fingerprint stays the same.
 */
export function fingerprint(cwd: string, mutated: string[]): string {
  const skip = new Set(mutated);
  const tree = runTool(cwd, "git", [
    "ls-tree",
    "-r",
    "HEAD",
    "--",
    "src",
    ...inputs,
  ]);
  const kept = tree
    .split(/\r?\n/)
    .filter((line) => !skip.has(line.slice(line.indexOf("\t") + 1)));
  return createHash("sha256").update(kept.join("\n")).digest("hex");
}

/**
 * keepIfValid deletes the saved incremental results when they were made against
 * different tests or sources, and records the fingerprint for the next run. It
 * says whether the saved results were kept.
 */
export function keepIfValid(cwd: string, file: string, key: string): boolean {
  const keyFile = join(cwd, `${file}.key`);
  const results = join(cwd, file);
  const saved = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
  const kept = existsSync(results) && saved === key;
  if (!kept) rmSync(results, { force: true });
  writeFileSync(keyFile, `${key}\n`);
  return kept;
}
