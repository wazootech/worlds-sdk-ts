import { join } from "node:path";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

/** packages is every first-party package a Worker with this one contains. */
const packages = [
  "reasoner",
  "sparql-engine",
  "worlds-cloudflare",
  "worlds-sdk",
  "worlds-sqlite",
];

/**
 * runInWorker bundles `worker.mjs` in a project that has this package installed,
 * with the settings Wrangler uses, and runs it in the Workers runtime on this
 * machine. It returns what the Worker answers.
 *
 * It requires one copy of each first-party package in the bundle: two copies of
 * the SPARQL engine can merge unrelated blank nodes in stored data.
 */
export async function runInWorker(project: string): Promise<string> {
  const bundle = await build({
    absWorkingDir: project,
    entryPoints: [join(project, "worker.mjs")],
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    target: "es2024",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
  });
  const directories = Object.keys(bundle.metafile.inputs).flatMap(
    (file) => /^.*node_modules\/@wazootech\/[^/]+/.exec(file)?.[0] ?? [],
  );
  const found = [...new Set(directories)].sort();
  const expected = packages.map((name) => `node_modules/@wazootech/${name}`);
  if (found.join() !== expected.join()) {
    throw new Error(`the Worker bundle contains ${found.join(", ")}`);
  }

  const miniflare = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0]!.text,
    compatibilityDate: "2026-07-01",
    // The SDK imports `node:events`.
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    durableObjects: { WORLD: "World" },
  });
  try {
    const response = await miniflare.dispatchFetch("http://localhost/");
    const text = await response.text();
    if (!response.ok) throw new Error(`the Worker failed: ${text}`);
    return text;
  } finally {
    await miniflare.dispose();
  }
}
