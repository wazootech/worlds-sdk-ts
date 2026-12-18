/**
 * check-package checks the published form of this package on Node.js, Bun,
 * Deno and in a Worker; see the root `scripts/check-package.ts`.
 *
 * Usage: `bun scripts/check-package.ts [target]`, where the target is a tarball
 * path or a registry spec such as `@wazootech/worlds-cloudflare@0.15.6`.
 */
import { resolve } from "node:path";
import { checkPackage } from "../../../scripts/check-package.ts";
import { runInWorker } from "./check-worker.ts";

await checkPackage({
  repository: resolve(import.meta.dirname, ".."),
  // probe.mjs and worker.mjs share the scenario.
  probeFiles: ["scenario.mjs", "worker.mjs"],
  runtimes: async (project) => ({ workers: await runInWorker(project) }),
});
