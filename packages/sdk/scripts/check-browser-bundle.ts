import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildSync } from "esbuild";
import { runTool } from "../../../scripts/run-tool.ts";

/** browserPaths are the export paths that must bundle for browsers. */
const browserPaths = ["./memory", "./shacl", "./tfjs-use"];

/**
 * checkBrowserBundle bundles the installed package for browsers with Bun and
 * esbuild, and throws when either fails. Bun replaces some `node:` modules with
 * polyfills and esbuild replaces none, so they fail on different imports.
 *
 * @param name The package's name.
 * @param folder The folder where the package is installed.
 */
export function checkBrowserBundle(name: string, folder: string): void {
  const project = resolve(folder, "../../..");
  for (const path of browserPaths) {
    const entry = join(project, `browser-${path.slice(2)}.mjs`);
    writeFileSync(entry, `export * from "${name}${path.slice(1)}";`);
    const outdir = join(project, "browser-bundle");
    const options = ["--target=browser", "--outdir", outdir];
    runTool(project, "bun", ["build", entry, ...options]);
    buildSync({
      absWorkingDir: project,
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
    });
  }
  console.log(
    `${name}: ${browserPaths.join(", ")} bundle for browsers with Bun and esbuild.`,
  );
}
