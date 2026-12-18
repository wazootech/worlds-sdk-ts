import { copyFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExpectedExports } from "./package-assertions.ts";
import { runTool } from "./run-tool.ts";

/** TypeCheckOptions says what assertTypes compiles, and how. */
export interface TypeCheckOptions {
  /** project is the folder the package is installed in. */
  project: string;
  /** name is the package's name. */
  name: string;
  /** expected is every name each export path must have. */
  expected: ExpectedExports;
  /** types are the type packages to load, as `--types`; omitted, none. */
  types?: string[];
  /** consumers are more files to copy into the project and compile. */
  consumers?: string[];
}

/**
 * assertTypes compiles an import of every exported name, and any consumer
 * files, with strict settings and without `skipLibCheck`, on tsc and Deno.
 */
export function assertTypes(options: TypeCheckOptions): void {
  const { project, name } = options;
  const lines = Object.entries(options.expected).map(
    ([subpath, { values, types }], index) => {
      const names = [...values, ...types].map(
        (name) => `${name} as ${name}${index}`,
      );
      return `import type { ${names.join(", ")} } from "${name}${subpath.slice(1)}";`;
    },
  );
  writeFileSync(join(project, "types.ts"), lines.join("\n"));
  const files = ["types.ts"];
  for (const consumer of options.consumers ?? []) {
    copyFileSync(consumer, join(project, basename(consumer)));
    files.push(basename(consumer));
  }
  const flags =
    "--ignoreConfig --noEmit --strict --module nodenext --target es2022 --lib es2022,dom,dom.iterable --skipLibCheck false".split(
      " ",
    );
  if (options.types) flags.push("--types", options.types.join(","));
  // The workspace installs TypeScript at its root, so resolve it from here.
  const typescript = import.meta.resolve("typescript/package.json");
  const compiler = join(dirname(fileURLToPath(typescript)), "bin/tsc");
  runTool(project, "node", [compiler, ...flags, ...files]);
  runTool(project, "deno", ["check", ...files]);
}
