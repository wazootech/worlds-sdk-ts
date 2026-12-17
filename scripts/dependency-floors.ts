/**
 * dependency-floors finds the lowest version each package of this workspace
 * allows of every first-party package that lives outside it (such as
 * `@wazootech/sparql-engine`), so CI can test against those versions instead
 * of the newest ones a fresh install picks.
 *
 * Usage: `bun scripts/dependency-floors.ts [--write]`. It fails if two packages
 * name different ranges for one dependency: one release, one floor. With
 * `--write`, it pins each floor in the root `package.json`'s `overrides`, for a
 * `bun install` without `--frozen-lockfile` to apply.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** Manifest is the part of a package.json read here. */
interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  overrides?: Record<string, string>;
}

/** readManifest reads and parses a package.json. */
function readManifest(file: string): Manifest {
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

/** collectRanges maps each outside first-party dependency to who asks for what. */
function collectRanges(): Map<string, Map<string, string[]>> {
  const ranges = new Map<string, Map<string, string[]>>();
  for (const entry of readdirSync("packages")) {
    const manifest = readManifest(join("packages", entry, "package.json"));
    for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
      if (!name.startsWith("@wazootech/") || range.startsWith("workspace:")) {
        continue;
      }
      const byRange = ranges.get(name) ?? new Map<string, string[]>();
      byRange.set(range, [...(byRange.get(range) ?? []), manifest.name]);
      ranges.set(name, byRange);
    }
  }
  return ranges;
}

const floors: Record<string, string> = {};
const problems: string[] = [];
for (const [name, byRange] of collectRanges()) {
  const found = [...byRange].map(([range, users]) => `${range} (${users})`);
  const floor = /^\^(\d+\.\d+\.\d+)$/.exec([...byRange.keys()][0])?.[1];
  if (byRange.size > 1) {
    problems.push(`${name} has more than one range: ${found.join(", ")}`);
  } else if (floor === undefined) {
    problems.push(`${name} needs a caret range such as ^1.2.3: ${found}`);
  } else {
    floors[name] = floor;
  }
}
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
for (const [name, floor] of Object.entries(floors)) {
  console.log(`${name}@${floor}`);
}
if (process.argv.includes("--write")) {
  const root = readManifest("package.json");
  root.overrides = { ...root.overrides, ...floors };
  writeFileSync("package.json", `${JSON.stringify(root, null, 2)}\n`);
}
