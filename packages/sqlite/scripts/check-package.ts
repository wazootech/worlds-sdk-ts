/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-sqlite@0.8.4`.
 */
import { resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";
import { assertNoImport } from "../../../scripts/package-assertions.ts";

await checkPackage({
  repository: resolve(import.meta.dirname, ".."),
  // `./sql-core` loads no database driver and no Node.js module, even through a
  // shared file of the build: the LibSQL and D1 packages use it where
  // `node:sqlite` doesn't exist.
  assertInstalled: ({ folder }) =>
    assertNoImport(
      folder,
      ["sql-core.js"],
      (specifier) => !specifier.startsWith("@wazootech/"),
    ),
});
