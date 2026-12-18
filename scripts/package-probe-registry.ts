import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "./run-tool.ts";

/** RegistryProbeOptions says what probeFromRegistry loads, and from where. */
export interface RegistryProbeOptions {
  /** project holds the probe files to copy. */
  project: string;
  /** spec is the package and version, such as `@wazootech/tools@0.2.2`. */
  spec: string;
  /** dependencies are the package's dependencies, by name and range. */
  dependencies: Record<string, string>;
  /** extras are the other packages the check installs, as npm specs. */
  extras: string[];
  /** files are the probe files, `probe.mjs` first. */
  files: string[];
  /** subpaths are the export paths to load, joined with commas. */
  subpaths: string;
}

/** splitSpec splits an npm spec such as `@scope/name@^1` into name and range. */
function splitSpec(spec: string): [string, string] {
  const at = spec.lastIndexOf("@");
  return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, ""];
}

/**
 * probeFromRegistry loads the package through Deno's own npm client, with the
 * probe files copied into an empty folder inside the project.
 */
export function probeFromRegistry(options: RegistryProbeOptions): string {
  const empty = join(options.project, "deno");
  mkdirSync(empty);
  for (const file of options.files) {
    copyFileSync(join(options.project, file), join(empty, file));
  }
  // The probe's own imports have no version, so this gives them the ones the
  // check installs.
  const ranges = [
    ...Object.entries(options.dependencies),
    ...options.extras.map(splitSpec),
  ];
  const imports = ranges.flatMap(([dependency, range]) => {
    const spec = range ? `${dependency}@${range}` : dependency;
    return [
      [dependency, `npm:${spec}`],
      [`${dependency}/`, `npm:/${spec}/`],
    ];
  });
  const map = { imports: Object.fromEntries(imports) };
  writeFileSync(join(empty, "map.json"), JSON.stringify(map));
  // Deno skips day-old releases by default, and this one is minutes old.
  const flags =
    "run --allow-all --no-config --node-modules-dir=none --minimum-dependency-age=0 --import-map=map.json";
  const probe = [options.files[0], `npm:${options.spec}`, options.subpaths];
  return runTool(empty, "deno", [...flags.split(" "), ...probe]);
}
