// Consumer smoke test: installs the PUBLISHED @wazootech/worlds-sdk into an empty
// project with Bun or Yarn, runs the hello-world flow (import, search, SPARQL),
// then type-checks the same file as a consumer would. check-package.ts covers
// npm and Deno.
//
//   node scripts/consumer-smoke.mjs bun
//   node scripts/consumer-smoke.mjs yarn
//
// It installs this checkout's version from npm, so run it after a publish.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tool = process.argv[2];
const plans = {
  bun: {
    add: ["bun", "add"],
    run: ["bun", "smoke.ts"],
    tsc: ["bunx", "tsc"],
  },
  // Yarn 4 (Berry) through Corepack, with the node-modules linker so the
  // hello-world and tsc resolve packages the way they do under npm. The empty
  // lockfile keeps Yarn from using a project in a parent folder.
  yarn: {
    packageManager: "yarn@4.9.2",
    files: { ".yarnrc.yml": "nodeLinker: node-modules\n", "yarn.lock": "" },
    add: ["corepack", "yarn", "add"],
    run: ["node", "smoke.ts"],
    tsc: ["corepack", "yarn", "tsc"],
  },
};
const plan = plans[tool];
if (!plan) {
  console.error("usage: consumer-smoke.mjs <bun|yarn>");
  process.exit(2);
}

const SMOKE = `
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
const store = new MemoryStore();
const client = new WorldsSdk({
  quadStore: new RdfjsQuadStore({ store }),
  searchIndex: new RdfjsSearchIndex(store),
  sparqlEngine: new WazooSparqlEngine({ store }),
});
await client.import({ source: { kind: "serialized", contentType: "text/turtle",
  data: '<http://example.com/s> <http://example.com/p> "Hello, World!" .' } });
const found = await client.search({ query: "Hello" });
const rows = await client.sparql({ query: "SELECT ?o WHERE { ?s ?p ?o }" });
if (!found.results?.length) throw new Error("search returned no results");
if (rows.kind !== "select" || rows.data.results.bindings.length !== 1) {
  throw new Error("bad SPARQL rows");
}
console.log("ok: import, search and sparql");
`;

const TSCONFIG = {
  compilerOptions: {
    module: "nodenext",
    moduleResolution: "nodenext",
    target: "es2022",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  },
  files: ["smoke.ts"],
};

const manifest = new URL("../package.json", import.meta.url);
const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
const dir = mkdtempSync(join(tmpdir(), `worlds-sdk-${tool}-`));
// Every argument is a constant above or comes from package.json, so joining into
// one shell string is safe.
const sh = (cmd) => execSync(cmd.join(" "), { cwd: dir, stdio: "inherit" });

const project = {
  name: "consumer",
  private: true,
  type: "module",
  ...(plan.packageManager && { packageManager: plan.packageManager }),
};

try {
  writeFileSync(join(dir, "package.json"), JSON.stringify(project));
  for (const [file, content] of Object.entries(plan.files ?? {})) {
    writeFileSync(join(dir, file), content);
  }
  writeFileSync(join(dir, "smoke.ts"), SMOKE);
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(TSCONFIG));
  sh([...plan.add, `${name}@${version}`, "@wazootech/sparql-engine"]);
  sh(plan.run);
  // A consumer's type-check is a separate failure mode from running (#268).
  sh([...plan.add, "-D", "typescript@5", "@types/node@24"]);
  sh(plan.tsc);
  console.log(`ok: ${name}@${version} with ${tool}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
