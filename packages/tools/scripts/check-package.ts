/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/tools@0.2.2`.
 */
import { resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";

await checkPackage({
  repository: resolve(import.meta.dirname, ".."),
  // The types of `ai` need `@types/json-schema`, which it doesn't install.
  extras: ["@types/json-schema"],
  // It calls every factory with a real Worlds client, as an app would.
  consumers: ["package-consumer.ts"],
});
