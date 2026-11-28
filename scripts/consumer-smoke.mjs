// Consumer smoke test: installs the PUBLISHED @worlds/sdk into a throwaway
// project and runs the hello-world flow (import, search, SPARQL) under Deno
// (from JSR) or Node.js/npm, Bun or Yarn (from JSR's npm compatibility layer),
// then type-checks the same file as a consumer would.
//
//   node scripts/consumer-smoke.mjs node
//   node scripts/consumer-smoke.mjs bun
//   node scripts/consumer-smoke.mjs yarn
//   node scripts/consumer-smoke.mjs deno
//
// It tests what is on JSR, not this checkout, so run it after a publish.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runtime = process.argv[2];
const plans = {
  node: {
    add: ["npx", "-y", "jsr", "add"],
    run: ["node", "smoke.mjs"],
    addDev: ["npm", "install", "-D", "typescript@5", "@types/node@24"],
    tsc: ["npx", "tsc"],
  },
  bun: {
    add: ["bunx", "jsr", "add"],
    run: ["bun", "smoke.mjs"],
    addDev: ["bun", "add", "-d", "typescript@5", "@types/node@24"],
    tsc: ["bunx", "tsc"],
  },
  // Yarn 4 (Berry) through Corepack, with the node-modules linker so the
  // hello-world and tsc resolve packages the way they do under npm.
  // `yarn dlx jsr add` registers the @jsr scope and adds the package.
  yarn: {
    packageManager: "yarn@4.9.2",
    yarnrc: "nodeLinker: node-modules\n",
    add: ["corepack", "yarn", "dlx", "jsr", "add"],
    run: ["node", "smoke.mjs"],
    addDev: ["corepack", "yarn", "add", "-D", "typescript@5", "@types/node@24"],
    tsc: ["corepack", "yarn", "tsc"],
  },
  // Deno holds back releases under a day old by default, which would test the
  // previous release right after a publish.
  deno: {
    config: { "deno.json": { minimumDependencyAge: "0" } },
    add: ["deno", "add", "--jsr"],
    run: ["deno", "run", "--allow-all", "smoke.ts"],
    tsc: ["deno", "check", "smoke.ts"],
  },
};
const plan = plans[runtime];
if (!plan) {
  console.error("usage: consumer-smoke.mjs <node|bun|yarn|deno>");
  process.exit(2);
}

const SMOKE = `
import { WorldsSdk } from "@worlds/sdk";
import { MemoryStore, WazooSparqlEngine } from "@wazoo/sparql-engine";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@worlds/sdk/rdfjs";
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

const TSCONFIG = JSON.stringify({
  compilerOptions: {
    module: "nodenext",
    moduleResolution: "nodenext",
    target: "es2022",
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  },
  files: ["smoke.ts"],
});

const dir = mkdtempSync(join(tmpdir(), `worlds-sdk-${runtime}-`));
// Every argument is a constant above, so joining into one shell string is safe.
const sh = (cmd) => execSync(cmd.join(" "), { cwd: dir, stdio: "inherit" });
/** assertLatest fails unless Deno locked the release JSR calls latest. */
async function assertLatest() {
  const response = await fetch("https://jsr.io/@worlds/sdk/meta.json");
  const { latest } = await response.json();
  const lock = JSON.parse(readFileSync(join(dir, "deno.lock"), "utf8"));
  const locked = Object.entries(lock.specifiers)
    .filter(([specifier]) => specifier.startsWith("jsr:@worlds/sdk@"))
    .map(([, version]) => version);
  if (!locked.includes(latest)) {
    throw new Error(
      `installed @worlds/sdk ${locked}, not the latest ${latest}`,
    );
  }
  console.log(`ok: @worlds/sdk ${latest} is installed`);
}

const config = plan.config ?? {
  "package.json": {
    name: "consumer",
    private: true,
    type: "module",
    ...(plan.packageManager && { packageManager: plan.packageManager }),
  },
};

try {
  for (const [file, content] of Object.entries(config)) {
    writeFileSync(join(dir, file), JSON.stringify(content));
  }
  if (plan.yarnrc) writeFileSync(join(dir, ".yarnrc.yml"), plan.yarnrc);
  writeFileSync(join(dir, "smoke.mjs"), SMOKE);
  writeFileSync(join(dir, "smoke.ts"), SMOKE);
  // Deno reads tsconfig.json too, so only the tsc toolchains get one.
  if (plan.addDev) writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  sh([...plan.add, "@worlds/sdk", "@wazoo/sparql-engine"]);
  if (runtime === "deno") await assertLatest();
  sh(plan.run);
  // A consumer's type-check is a separate failure mode from running (#268).
  if (plan.addDev) sh(plan.addDev);
  sh(plan.tsc);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
