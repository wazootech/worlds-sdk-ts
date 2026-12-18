import { deepStrictEqual } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** ExpectedExports is every name each export path must have, by kind. */
export type ExpectedExports = Record<
  string,
  { values: string[]; types: string[] }
>;

/** readExpectedExports reads a package's `scripts/package-exports.json`. */
export function readExpectedExports(repository: string): ExpectedExports {
  const file = join(repository, "scripts/package-exports.json");
  return JSON.parse(readFileSync(file, "utf8")) as ExpectedExports;
}

/** assertImportable rejects imports that only resolve inside this repository. */
export function assertImportable(installed: string): void {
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

/** assertValues compares what loaded with the expected values, both ways. */
export function assertValues(
  loaded: Record<string, string[]>,
  expected: ExpectedExports,
): void {
  const wanted = Object.entries(expected).map(
    ([subpath, { values }]) => [subpath, values] as const,
  );
  deepStrictEqual(
    loaded,
    Object.fromEntries(wanted),
    "the package's exports differ from scripts/package-exports.json",
  );
}

/**
 * assertNoImport requires that no file of `dist/` that the entry files load,
 * directly or through a shared file of the build, imports a module that
 * `forbidden` matches. Static and dynamic imports both count.
 */
export function assertNoImport(
  installed: string,
  entries: string[],
  forbidden: (specifier: string) => boolean,
): void {
  // A quoted `"from"` is a string, not an import.
  const imports = /(?<![\w"'.])(?:from|import\s*\(?)\s*["']([^"'\s,]+)["']/g;
  const files = new Set(entries);
  for (const file of files) {
    const source = readFileSync(join(installed, "dist", file), "utf8");
    // A line that starts with `*` or `//` is a comment, such as an example.
    const code = source.replaceAll(/^\s*(?:\*|\/\/).*$/gm, "");
    for (const [, from = ""] of code.matchAll(imports)) {
      if (from.startsWith(".")) {
        files.add(join(dirname(file), from).replaceAll("\\", "/"));
      } else if (forbidden(from)) {
        throw new Error(`dist/${file} loads ${from}`);
      }
    }
  }
}

/** distFiles lists the JavaScript files of an installed package's `dist/`. */
export function distFiles(installed: string): string[] {
  const dist = join(installed, "dist");
  return readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => file.replaceAll("\\", "/"));
}
