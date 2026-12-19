/**
 * check-package checks the published form of this package on Node.js, Bun and
 * Deno; see the root `scripts/check-package.ts`. It also checks the license
 * notices, the browser bundles and an install without the optional peers.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-sdk@0.11.3`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";
import { checkBrowserBundle } from "./check-browser-bundle.ts";
import { checkDefaultInstall, peerOnlyPaths } from "./check-default-install.ts";

const repository = resolve(import.meta.dirname, "..");
const { peerDependencies } = JSON.parse(
  readFileSync(join(repository, "package.json"), "utf8"),
) as { peerDependencies: Record<string, string> };

await checkPackage({
  repository,
  // The types of `ai` need `@types/json-schema`, which it doesn't install.
  // TensorFlow.js is an optional peer that only `./tfjs-use` needs.
  extras: [
    "@types/json-schema",
    ...Object.entries(peerDependencies).map(
      ([peer, range]) => `${peer}@${range}`,
    ),
  ],
  types: ["node"],
  peerOnlyPaths,
  assertInstalled: ({ name, folder, target, subpaths }) => {
    // The build drops most license comments, so this file holds the full texts.
    if (!existsSync(join(folder, "THIRD_PARTY_NOTICES.md"))) {
      throw new Error("THIRD_PARTY_NOTICES.md is missing from the package");
    }
    checkBrowserBundle(name, folder);
    checkDefaultInstall(target, name, subpaths);
  },
});
