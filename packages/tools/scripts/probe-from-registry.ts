import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "./run-tool.ts";

/** Manifest is the part of the installed package.json read here. */
export interface Manifest {
  version: string;
  exports: Record<string, unknown>;
  dependencies: Record<string, string>;
}

/**
 * probeFromRegistry loads the package through Deno's own npm client, with the
 * probe copied from the project into an empty folder inside it.
 */
export function probeFromRegistry(
  project: string,
  name: string,
  manifest: Manifest,
  subpaths: string,
): string {
  const empty = join(project, "deno");
  mkdirSync(empty);
  copyFileSync(join(project, "probe.mjs"), join(empty, "probe.mjs"));
  // The probe's own imports have no version, so this gives them the package's.
  const imports = Object.entries(manifest.dependencies).flatMap(
    ([dependency, range]) => [
      [dependency, `npm:${dependency}@${range}`],
      [`${dependency}/`, `npm:/${dependency}@${range}/`],
    ],
  );
  const map = { imports: Object.fromEntries(imports) };
  writeFileSync(join(empty, "map.json"), JSON.stringify(map));
  // Deno skips day-old releases by default, and this one is minutes old.
  const flags =
    "run --allow-all --no-config --node-modules-dir=none --minimum-dependency-age=0 --import-map=map.json";
  const probe = ["probe.mjs", `npm:${name}@${manifest.version}`, subpaths];
  return runTool(empty, "deno", [...flags.split(" "), ...probe]);
}
