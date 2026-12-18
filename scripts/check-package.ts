/**
 * check-package installs the published form of a package into an empty project
 * and uses it the way a consumer would: every export loads on Node.js, Bun and
 * Deno, the main ones give the same results on all three, and the types compile
 * without `skipLibCheck`. The source tests cannot see a missing file, a wrong
 * `exports` path or a dependency nobody declared.
 *
 * Each package's `scripts/check-package.ts` calls checkPackage with what is
 * particular to it. Usage, in a package folder:
 * `bun scripts/check-package.ts [target]`. The target is a tarball path or a
 * registry spec such as `@wazootech/worlds-sdk@0.11.3`. Without one, it packs
 * the current `dist/`, so run `bun run build` first.
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { installTarget } from "./install-target.ts";
import { assertImportable, readExpectedExports } from "./package-assertions.ts";
import { type MoreRuntimes, probeRuntimes } from "./package-runtimes.ts";
import { assertTypes } from "./package-types.ts";

/** InstalledPackage is the package as the check installed it. */
export interface InstalledPackage {
  /** name is the package's name. */
  name: string;
  /** folder is where the package is installed. */
  folder: string;
  /** target is the tarball path or registry spec that was installed. */
  target: string;
  /** subpaths are the export paths of the installed package.json. */
  subpaths: string[];
}

/** PackageCheck is what is particular to one package's check. */
export interface PackageCheck {
  /** repository is the package's folder. */
  repository: string;
  /** extras are more npm specs to install, such as missing type packages. */
  extras?: string[];
  /** types are the type packages the type check loads, as tsc's `--types`. */
  types?: string[];
  /** consumers are more files in `scripts/` that the type check compiles. */
  consumers?: string[];
  /** probeFiles are more `scripts/package-<file>` files the probe imports. */
  probeFiles?: string[];
  /**
   * peerOnlyPaths are export paths that need an optional peer. Deno's npm
   * client installs none, so its probe skips them.
   */
  peerOnlyPaths?: string[];
  /** assertInstalled checks the installed package further. */
  assertInstalled?: (installed: InstalledPackage) => void;
  /** runtimes runs the probe on more runtimes and returns outputs by name. */
  runtimes?: MoreRuntimes;
}

/** Manifest is the part of the installed package.json read here. */
interface Manifest {
  name: string;
  version: string;
  exports: Record<string, unknown>;
  dependencies?: Record<string, string>;
}

/** readManifest reads the package.json in a folder. */
function readManifest(folder: string): Manifest {
  const file = join(folder, "package.json");
  return JSON.parse(readFileSync(file, "utf8")) as Manifest;
}

/** check runs every step of the package check in the project. */
async function check(options: PackageCheck, project: string): Promise<void> {
  const { repository, extras = [] } = options;
  const argument = process.argv[2];
  const { name } = readManifest(repository);
  const expected = readExpectedExports(repository);
  const target = installTarget({ repository, project, name, argument, extras });
  const folder = join(project, "node_modules", name);
  assertImportable(folder);
  const manifest = readManifest(folder);
  const subpaths = Object.keys(manifest.exports);
  options.assertInstalled?.({ name, folder, target, subpaths });
  const consumers = (options.consumers ?? []).map((file) =>
    join(repository, "scripts", file),
  );
  assertTypes({ project, name, expected, types: options.types, consumers });

  const files = ["probe.mjs", ...(options.probeFiles ?? [])];
  for (const file of files) {
    const source = join(repository, `scripts/package-${file}`);
    copyFileSync(source, join(project, file));
  }
  const registry = argument?.startsWith(`${name}@`)
    ? { dependencies: manifest.dependencies ?? {}, extras, files }
    : undefined;
  const seen = await probeRuntimes({
    project,
    name,
    version: manifest.version,
    subpaths,
    expected,
    registry,
    peerOnlyPaths: options.peerOnlyPaths ?? [],
    runtimes: options.runtimes,
  });
  console.log(
    `${name}@${manifest.version}: ${subpaths.length} exports load, the types compile, and node, ${seen.join(", ")} agree.`,
  );
}

/** checkPackage runs the package check for the target in `process.argv`. */
export async function checkPackage(options: PackageCheck): Promise<void> {
  const project = mkdtempSync(join(tmpdir(), "check-package-"));
  try {
    await check(options, project);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
