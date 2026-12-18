/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-indexeddb@0.3.4`.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";

const repository = resolve(import.meta.dirname, "..");
const { devDependencies } = JSON.parse(
  readFileSync(join(repository, "package.json"), "utf8"),
) as { devDependencies: Record<string, string> };

await checkPackage({
  repository,
  // The probe uses what the source tests use: no runtime here has IndexedDB.
  extras: [`fake-indexeddb@${devDependencies["fake-indexeddb"]}`],
});
