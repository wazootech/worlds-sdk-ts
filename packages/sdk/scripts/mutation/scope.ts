import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "../../../../scripts/run-tool.ts";
import { mutableFiles, parseDiff, testFile } from "./diff.ts";
import { readAliases, relatedTests } from "./imports.ts";
import type { ChangedLines } from "./ranges.ts";

/** maxTests is the most related test files a run lists before it uses the full suite. */
export const maxTests = 40;

/** Scope is what one pull request's run mutates and which tests it runs. */
export interface Scope {
  /** The changed lines Stryker may mutate. */
  changed: ChangedLines;
  /** The related test files; empty when the run falls back. */
  tests: string[];
  /** Why the run uses the repository's normal test command, when it does. */
  fallback?: string;
}

/** fileReader returns a cached reader of repository-relative files; missing ones read as undefined. */
export function fileReader(cwd: string): (file: string) => string | undefined {
  const cache = new Map<string, string | undefined>();
  return (file) => {
    if (!cache.has(file)) {
      const path = join(cwd, file);
      const isFile = existsSync(path) && statSync(path).isFile();
      cache.set(file, isFile ? readFileSync(path, "utf8") : undefined);
    }
    return cache.get(file);
  };
}

/**
 * findScope diffs HEAD against the merge base with `base`, keeps the lines the
 * Stryker `mutate` patterns select, and finds the tests that import those files.
 */
export function findScope(
  cwd: string,
  base: string,
  patterns: string[],
): Scope {
  const diff = runTool(cwd, "git", [
    "diff",
    "--unified=0",
    "--no-color",
    "--no-ext-diff",
    // Paths relative to this package, like the `mutate` patterns.
    "--relative",
    `${base}...HEAD`,
    "--",
    "src",
  ]);
  const changed = mutableFiles(parseDiff(diff), patterns);
  if (changed.size === 0) return { changed, tests: [] };
  const read = fileReader(cwd);
  const allTests = runTool(cwd, "git", ["ls-files"])
    .split(/\r?\n/)
    .filter((file) => testFile.test(file) && !file.includes("node_modules/"));
  const aliases = readAliases(read("tsconfig.json"));
  const tests = relatedTests([...changed.keys()], allTests, read, aliases);
  if (tests.length === 0) {
    return {
      changed,
      tests,
      fallback: "no test file imports the changed files",
    };
  }
  if (tests.length > maxTests) {
    const fallback = `${tests.length} related test files, over the cap of ${maxTests}`;
    return { changed, tests: [], fallback };
  }
  return { changed, tests };
}
