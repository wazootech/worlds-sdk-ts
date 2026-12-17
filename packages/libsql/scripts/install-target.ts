import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { workspaceDependencies } from "../../../scripts/workspace-dependencies.ts";
import { runTool } from "./run-tool.ts";

/** InstallTargetOptions says what to install where. */
export interface InstallTargetOptions {
  /** repository is this package's folder. */
  repository: string;
  /** project is the empty project to install into. */
  project: string;
  /** name is this package's name, to tell a registry spec from a path. */
  name: string;
  /** argument is a tarball path or registry spec; omitted, a fresh pack. */
  argument: string | undefined;
}

/**
 * installTarget installs the argument, or a fresh pack, into the project. For
 * a local tarball it also packs and installs the workspace packages this one
 * depends on: in a release they have new versions that are not on npm yet.
 */
export function installTarget(options: InstallTargetOptions): void {
  const { repository, project, name, argument } = options;
  // Pack the way publish.yml does: `bun pm pack` replaces a `workspace:*`
  // dependency with the version it points to, and `npm pack` would not.
  const pack = "pm pack --quiet --ignore-scripts --destination".split(" ");
  const packInto = (folder: string) =>
    runTool(folder, "bun", [...pack, project]);
  let targets = [argument ?? packInto(repository)];
  if (!targets[0].startsWith(`${name}@`)) {
    targets = [
      ...workspaceDependencies(repository).map(packInto),
      resolve(targets[0]),
    ];
  }
  const empty = '{"private":true,"type":"module"}';
  writeFileSync(join(project, "package.json"), empty);
  const flags =
    "--legacy-peer-deps=false --prefer-online --no-audit --no-fund".split(" ");
  runTool(project, "npm", ["install", ...flags, ...targets]);
}
