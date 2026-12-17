import { defineConfig } from "tsdown";

// Nothing is bundled, so an app loads one copy of each package: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if a package gets bundled, or if the imported packages change.
// Update `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    sparql: "src/sparql.ts",
    search: "src/search.ts",
    import: "src/import.ts",
    export: "src/export.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: {
    onlyBundle: [],
    onlyImport: [
      "@wazootech/sparql-engine",
      "@wazootech/worlds-sdk",
      "ai",
      "zod",
    ],
  },
});
