import { defineConfig } from "tsdown";

// Nothing is bundled, so an app loads one copy of each package: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if a package gets bundled, or if the imported packages change.
// Update `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    "quad-store": "src/cloudflare/quad-store/mod.ts",
    "search-index": "src/cloudflare/search-index/mod.ts",
    "rdfjs-store": "src/cloudflare/rdfjs-store/mod.ts",
    schema: "src/cloudflare/schema/d1-schema-builder.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: {
    onlyBundle: [],
    onlyImport: [
      "@langchain/textsplitters",
      "@rdfjs/types",
      "@wazootech/reasoner",
      "@wazootech/sparql-engine",
      "@wazootech/worlds-sdk",
      "@wazootech/worlds-sqlite",
      "re2js",
    ],
  },
});
