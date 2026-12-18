import { assertValues, type ExpectedExports } from "./package-assertions.ts";
import {
  probeFromRegistry,
  type RegistryProbeOptions,
} from "./package-probe-registry.ts";
import { runTool } from "./run-tool.ts";

/** MoreRuntimes runs the probe on more runtimes and returns outputs by name. */
export type MoreRuntimes = (project: string) => Promise<Record<string, string>>;

/** RuntimeProbeOptions says where probeRuntimes runs the probe, and on what. */
export interface RuntimeProbeOptions {
  /** project has the package installed and `probe.mjs` copied in. */
  project: string;
  /** name is the package's name. */
  name: string;
  /** version is the installed version. */
  version: string;
  /** subpaths are the export paths to load. */
  subpaths: string[];
  /** expected is every name each export path must have. */
  expected: ExpectedExports;
  /** registry, for a registry spec, also loads the package through Deno's npm client. */
  registry?: Pick<RegistryProbeOptions, "dependencies" | "extras" | "files">;
  /** peerOnlyPaths are export paths Deno's npm client cannot load. */
  peerOnlyPaths: string[];
  /** runtimes runs the probe on more runtimes and returns outputs by name. */
  runtimes?: MoreRuntimes;
}

/** ProbeResult is the part of package-probe.mjs's output read here. */
interface ProbeResult {
  exports: Record<string, string[]>;
}

/** withoutPaths drops some export paths from a probe's output. */
function withoutPaths(output: string, subpaths: string[]): string {
  if (subpaths.length === 0) return output;
  const result = JSON.parse(output) as ProbeResult;
  for (const subpath of subpaths) delete result.exports[subpath];
  return JSON.stringify(result);
}

/**
 * probeRuntimes runs the probe on Node.js, checks what loaded against the
 * expected exports, then requires the same output from Bun, Deno and any other
 * runtime. It prints the output and returns the names of the other runtimes.
 */
export async function probeRuntimes(
  options: RuntimeProbeOptions,
): Promise<string[]> {
  const { project, name, subpaths, peerOnlyPaths } = options;
  const probe = ["probe.mjs", name, subpaths.join(",")];
  const expected = runTool(project, "node", probe);
  assertValues((JSON.parse(expected) as ProbeResult).exports, options.expected);
  const seen: Record<string, string> = {
    bun: runTool(project, "bun", probe),
    deno: runTool(project, "deno", ["run", "--allow-all", ...probe]),
    ...(await options.runtimes?.(project)),
  };
  if (options.registry) {
    const paths = subpaths.filter((path) => !peerOnlyPaths.includes(path));
    seen["deno (npm:)"] = probeFromRegistry({
      ...options.registry,
      project,
      spec: `${name}@${options.version}`,
      subpaths: paths.join(","),
    });
  }
  for (const [runtime, output] of Object.entries(seen)) {
    const skipped = runtime === "deno (npm:)" ? peerOnlyPaths : [];
    if (output === withoutPaths(expected, skipped)) continue;
    throw new Error(`${runtime} differs from node:\n${output}\n${expected}`);
  }
  console.log(expected);
  return Object.keys(seen);
}
