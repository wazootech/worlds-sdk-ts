import { defineConfig } from "tsdown";

// Nothing is bundled, so an app loads one copy of each package: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if a package gets bundled, or if the imported packages change.
// Update `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    "sql-core": "src/sql-core/mod.ts",
    "quad-store": "src/sqlite/quad-store/mod.ts",
    "search-index": "src/sqlite/search-index/mod.ts",
    "rdfjs-store": "src/sqlite/rdfjs-store/mod.ts",
    schema: "src/sqlite/schema/sqlite-schema-builder.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: {
    neverBundle: [/^node:/],
    onlyBundle: [],
    onlyImport: [
      "@langchain/textsplitters",
      "@rdfjs/types",
      "@wazootech/sparql-engine",
      "@wazootech/worlds-sdk",
      "node:module",
      "node:path",
      "node:process",
      "node:sqlite",
      "node:url",
      "sqlite-vec",
    ],
  },
});
