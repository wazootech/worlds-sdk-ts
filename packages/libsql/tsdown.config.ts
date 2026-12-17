import { defineConfig } from "tsdown";

// Nothing is bundled, so an app loads one copy of each package: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if a package gets bundled, or if the imported packages change.
// Update `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    "quad-store": "src/libsql/quad-store/mod.ts",
    "search-index": "src/libsql/search-index/mod.ts",
    "rdfjs-store": "src/libsql/rdfjs-store/mod.ts",
    schema: "src/libsql/schema/libsql-schema-builder.ts",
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
      "@libsql/client",
      "@rdfjs/types",
      "@wazootech/sparql-engine",
      "@wazootech/worlds-sdk",
      "@wazootech/worlds-sqlite",
      "node:stream",
    ],
  },
});
