import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool } from "../../../scripts/run-tool.ts";

/** peerOnlyPaths are the export paths that need an optional peer to load. */
export const peerOnlyPaths = ["./tfjs-use"];

/** peerOnlyPackages must stay out of a default install. */
const peerOnlyPackages = [
  "@tensorflow/tfjs",
  "@tensorflow/tfjs-core",
  "core-js",
];

/**
 * checkDefaultInstall installs the target without its optional peers, the way
 * `npm install @wazootech/worlds-sdk` does, and checks that TensorFlow.js stays
 * out and every other export path loads on Node.js.
 */
export function checkDefaultInstall(
  target: string,
  name: string,
  subpaths: string[],
): void {
  const project = mkdtempSync(join(tmpdir(), "check-default-install-"));
  writeFileSync(
    join(project, "package.json"),
    '{"private":true,"type":"module"}',
  );
  // npm 7 and newer install required peers but leave optional ones out.
  const flags =
    "--legacy-peer-deps=false --prefer-online --no-audit --no-fund".split(" ");
  runTool(project, "npm", ["install", ...flags, target]);
  for (const peer of peerOnlyPackages) {
    if (existsSync(join(project, "node_modules", peer))) {
      throw new Error(`a default install pulled in ${peer}`);
    }
  }
  const paths = subpaths.filter((path) => !peerOnlyPaths.includes(path));
  const imports = paths
    .map((subpath) => `await import("${name}${subpath.slice(1)}");`)
    .join("\n");
  writeFileSync(join(project, "load.mjs"), imports);
  runTool(project, "node", ["load.mjs"]);
  console.log(
    `${name}: a default install leaves out ${peerOnlyPackages.join(", ")}, and ${paths.length} exports load without them.`,
  );
}
