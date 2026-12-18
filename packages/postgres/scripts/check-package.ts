/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-postgres@0.4.3`.
 */
import { resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";
import { assertNoImport } from "../../../scripts/package-assertions.ts";

await checkPackage({
  repository: resolve(import.meta.dirname, ".."),
  // Only the main export loads PGlite, even through a shared file of the build:
  // it is a whole Postgres in WebAssembly, which an app with a server doesn't
  // need.
  assertInstalled: ({ folder, subpaths }) =>
    assertNoImport(
      folder,
      subpaths
        .filter((path) => path !== ".")
        .map((path) => `${path.slice(2)}.js`),
      (specifier) => specifier.startsWith("@electric-sql/"),
    ),
});
