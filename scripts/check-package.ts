/**
 * check-package installs the published form of this package into an empty
 * project and uses it the way a consumer would: every export loads on Node.js,
 * Bun and Deno, the main ones give the same results on all three, and the types
 * compile without `skipLibCheck`. The source tests cannot see a missing file, a
 * wrong `exports` path or a dependency nobody declared.
 *
 * Usage: `bun scripts/check-package.ts [target]`. The target is a tarball path
 * or a registry spec such as `@wazootech/tools@0.2.2`. Without one, it
 * packs the current `dist/`, so run `bun run build` first.
 */
import { deepStrictEqual } from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { type Manifest, probeFromRegistry } from "./probe-from-registry.ts";
import { runTool } from "./run-tool.ts";

const repository = resolve(import.meta.dirname, "..");
const { name } = JSON.parse(
  readFileSync(join(repository, "package.json"), "utf8"),
) as { name: string };
/** expectedExports is every name each export path must have, by kind. */
const expectedExports = JSON.parse(
  readFileSync(join(repository, "scripts/package-exports.json"), "utf8"),
) as Record<string, { values: string[]; types: string[] }>;
const project = mkdtempSync(join(tmpdir(), "check-package-"));

/** installTarget installs the argument, or a fresh pack, into the project. */
function installTarget(argument: string | undefined): void {
  let target = argument;
  if (target === undefined) {
    const pack = ["pack", "--silent", "--pack-destination", project];
    target = join(project, runTool(repository, "npm", pack));
  } else if (!target.startsWith(`${name}@`)) {
    target = resolve(target);
  }
  const empty = '{"private":true,"type":"module"}';
  writeFileSync(join(project, "package.json"), empty);
  const flags =
    "--legacy-peer-deps=false --prefer-online --no-audit --no-fund".split(" ");
  // The types of `ai` need `@types/json-schema`, which it doesn't install.
  const packages = [target, "@types/json-schema"];
  runTool(project, "npm", ["install", ...flags, ...packages]);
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

/**
 * assertTypes compiles an import of every exported name, and a call of every
 * factory with a real Worlds client, with strict settings.
 */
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
  const consumer = join(repository, "scripts/package-consumer.ts");
  copyFileSync(consumer, join(project, "consumer.ts"));
  const flags =
    "--ignoreConfig --noEmit --strict --module nodenext --target es2022 --lib es2022,dom,dom.iterable --skipLibCheck false";
  const compiler = join(repository, "node_modules/typescript/bin/tsc");
  runTool(project, "node", [
    compiler,
    ...flags.split(" "),
    "types.ts",
    "consumer.ts",
  ]);
  runTool(project, "deno", ["check", "types.ts", "consumer.ts"]);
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

function check(argument: string | undefined): void {
  installTarget(argument);
  const installed = join(project, "node_modules", name);
  assertImportable(installed);
  const manifest = JSON.parse(
    readFileSync(join(installed, "package.json"), "utf8"),
  ) as Manifest;
  const subpaths = Object.keys(manifest.exports);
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
    const list = subpaths.join(",");
    seen["deno (npm:)"] = probeFromRegistry(project, name, manifest, list);
  }
  for (const [runtime, output] of Object.entries(seen)) {
    if (output === expected) continue;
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
