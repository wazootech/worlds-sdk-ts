/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-libsql@0.7.4`.
 */
import { resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";
import {
  assertNoImport,
  distFiles,
} from "../../../scripts/package-assertions.ts";

await checkPackage({
  repository: resolve(import.meta.dirname, ".."),
  types: ["node"],
  // No built file loads `@libsql/client`. The caller passes a client in, so an
  // app can use the web client where the default one, with its native code,
  // doesn't run.
  assertInstalled: ({ folder }) =>
    assertNoImport(folder, distFiles(folder), (specifier) =>
      specifier.startsWith("@libsql/client"),
    ),
});
