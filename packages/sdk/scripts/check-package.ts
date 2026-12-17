/**
 * check-package installs the published form of this package into an empty
 * project and uses it the way a consumer would: every export loads on Node.js,
 * Bun and Deno, the main ones give the same results on all three, and the types
 * compile without `skipLibCheck`. The source tests cannot see a missing file, a
 * wrong `exports` path or a dependency nobody declared.
 *
 * Usage: `bun scripts/check-package.ts [target]`. The target is a tarball path
 * or a registry spec such as `@wazootech/worlds-sdk@0.11.3`. Without one, it
 * packs the current `dist/`, so run `bun run build` first.
 */
import { deepStrictEqual } from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  checkDefaultInstall,
  needsNoPeer,
  withoutPeerPaths,
} from "./check-default-install.ts";
import { runTool } from "./run-tool.ts";

const repository = resolve(import.meta.dirname, "..");
const { name, peerDependencies = {} } = JSON.parse(
  readFileSync(join(repository, "package.json"), "utf8"),
) as { name: string; peerDependencies?: Record<string, string> };
/** expectedExports is every name each export path must have, by kind. */
const expectedExports = JSON.parse(
  readFileSync(join(repository, "scripts/package-exports.json"), "utf8"),
) as Record<string, { values: string[]; types: string[] }>;
const project = mkdtempSync(join(tmpdir(), "check-package-"));

/**
 * installTarget installs the argument, or a fresh pack, into the project, and
 * returns what it installed.
 */
function installTarget(argument: string | undefined): string {
  let target = argument;
  if (target === undefined) {
    // Pack the way publish.yml does: `bun pm pack` replaces a `workspace:*`
    // dependency with the version it points to, and `npm pack` would not.
    const pack = "pm pack --quiet --ignore-scripts --destination".split(" ");
    target = runTool(repository, "bun", [...pack, project]);
  } else if (!target.startsWith(`${name}@`)) {
    target = resolve(target);
  }
  writeFileSync(
    join(project, "package.json"),
    '{"private":true,"type":"module"}',
  );
  const flags =
    "--legacy-peer-deps=false --prefer-online --no-audit --no-fund".split(" ");
  // The types of `ai` need `@types/json-schema`, which it doesn't install.
  // TensorFlow.js is an optional peer that only `./tfjs-use` needs.
  const peers = Object.entries(peerDependencies).map(([p, v]) => `${p}@${v}`);
  const packages = [target, "@types/json-schema", ...peers];
  runTool(project, "npm", ["install", ...flags, ...packages]);
  return target;
}

/** assertImportable rejects imports that only resolve inside this repository. */
function assertImportable(installed: string): void {
  // A line that starts with `*` is an example in a comment.
  const local =
    /^(?!\s*\*).*\b(?:from|import)\s*\(?\s*["'](?:@jsr\/|@std\/|@\/|[^"']*\.ts["'])/m;
  const files = readdirSync(installed, { recursive: true, encoding: "utf8" });
  for (const file of files.filter((file) => /\.(js|d\.ts)$/.test(file))) {
    if (local.test(readFileSync(join(installed, file), "utf8"))) {
      throw new Error(`${file} imports something consumers cannot resolve`);
    }
  }
}

/** assertNotices requires the licenses of the third-party code in `dist/`. */
function assertNotices(installed: string): void {
  // The build drops most license comments, so this file holds the full texts.
  if (existsSync(join(installed, "THIRD_PARTY_NOTICES.md"))) return;
  throw new Error("THIRD_PARTY_NOTICES.md is missing from the package");
}

/** assertTypes compiles an import of every exported name, with strict settings. */
function assertTypes(): void {
  const lines = Object.entries(expectedExports).map(
    ([subpath, { values, types }], index) => {
      const names = [...values, ...types].map(
        (name) => `${name} as ${name}${index}`,
      );
      return `import type { ${names.join(", ")} } from "${name}${subpath.slice(1)}";`;
    },
  );
  writeFileSync(join(project, "types.ts"), lines.join("\n"));
  const flags =
    "--ignoreConfig --noEmit --strict --module nodenext --target es2022 --lib es2022,dom,dom.iterable --types node --skipLibCheck false";
  // Resolved, because the workspace installs TypeScript at its root.
  const typescript = import.meta.resolve("typescript/package.json");
  const compiler = join(dirname(fileURLToPath(typescript)), "bin/tsc");
  runTool(project, "node", [compiler, ...flags.split(" "), "types.ts"]);
  runTool(project, "deno", ["check", "types.ts"]);
}

/** ProbeResult is the part of package-probe.mjs's output read here. */
interface ProbeResult {
  exports: Record<string, string[]>;
}

/** assertValues compares what loaded with the expected values, both ways. */
function assertValues(loaded: ProbeResult["exports"]): void {
  const wanted = Object.entries(expectedExports).map(
    ([subpath, { values }]) => [subpath, values] as const,
  );
  deepStrictEqual(
    loaded,
    Object.fromEntries(wanted),
    "the package's exports differ from scripts/package-exports.json",
  );
}

/** probeFromRegistry loads the package through Deno's own npm client. */
function probeFromRegistry(version: string, subpaths: string): string {
  const empty = join(project, "deno");
  mkdirSync(empty);
  copyFileSync(join(project, "probe.mjs"), join(empty, "probe.mjs"));
  // Deno skips day-old releases by default, and this one is minutes old.
  const flags =
    "run --allow-all --no-config --node-modules-dir=none --minimum-dependency-age=0";
  const probe = ["probe.mjs", `npm:${name}@${version}`, subpaths];
  return runTool(empty, "deno", [...flags.split(" "), ...probe]);
}

function check(argument: string | undefined): void {
  const target = installTarget(argument);
  const installed = join(project, "node_modules", name);
  assertImportable(installed);
  assertNotices(installed);
  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  ) as { version: string; exports: Record<string, unknown> };
  const subpaths = Object.keys(manifest.exports);
  checkDefaultInstall(target, name, subpaths);
  assertTypes();

  const source = join(repository, "scripts/package-probe.mjs");
  copyFileSync(source, join(project, "probe.mjs"));
  const probe = ["probe.mjs", name, subpaths.join(",")];
  const expected = runTool(project, "node", probe);
  assertValues((JSON.parse(expected) as ProbeResult).exports);
  const seen: Record<string, string> = {
    bun: runTool(project, "bun", probe),
    deno: runTool(project, "deno", ["run", "--allow-all", ...probe]),
  };
  if (argument?.startsWith(`${name}@`)) {
    // Deno's npm client installs no optional peers, so skip what needs one.
    const list = subpaths.filter(needsNoPeer).join(",");
    seen["deno (npm:)"] = probeFromRegistry(manifest.version, list);
  }
  for (const [runtime, output] of Object.entries(seen)) {
    const want =
      runtime === "deno (npm:)" ? withoutPeerPaths(expected) : expected;
    if (output === want) continue;
    throw new Error(`${runtime} differs from node:\n${output}\n${expected}`);
  }
  console.log(expected);
  console.log(
    `${name}@${manifest.version}: ${subpaths.length} exports load, the types compile, and node, ${Object.keys(seen).join(", ")} agree.`,
  );
}

try {
  check(process.argv[2]);
} finally {
  rmSync(project, { recursive: true, force: true });
}
