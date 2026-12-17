import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Manifest is the part of a package.json read here. */
interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
}

/** readManifest reads the package.json in a package folder. */
function readManifest(directory: string): Manifest {
  return JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  ) as Manifest;
}

/**
 * workspaceDependencies returns the folders of the packages that the package
 * in `directory` depends on with `workspace:`, directly or through each other,
 * each after the ones it depends on. A release bumps them all together, so a
 * check of the release must install them from this workspace: their new
 * versions are not on npm yet.
 */
export function workspaceDependencies(directory: string): string[] {
  const packages = resolve(directory, "..");
  const folders = new Map<string, string>();
  for (const entry of readdirSync(packages)) {
    const folder = join(packages, entry);
    if (existsSync(join(folder, "package.json"))) {
      folders.set(readManifest(folder).name, folder);
    }
  }
  const ordered: string[] = [];
  const visit = (folder: string): void => {
    const dependencies = readManifest(folder).dependencies ?? {};
    for (const [name, range] of Object.entries(dependencies)) {
      if (!range.startsWith("workspace:")) continue;
      const dependency = folders.get(name);
      if (dependency === undefined) {
        throw new Error(`${name} is not a package of this workspace`);
      }
      if (ordered.includes(dependency)) continue;
      visit(dependency);
      ordered.push(dependency);
    }
  };
  visit(resolve(directory));
  return ordered;
}
