import { defineConfig } from "tsdown";

// Nothing is bundled, so an app loads one copy of each package: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if a package gets bundled, or if the imported packages change. No
// `node:` module may be in the list, because this package runs in browsers.
// Update `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    "rdfjs-store": "src/indexeddb/rdfjs-store/mod.ts",
    "search-index": "src/indexeddb/search-index/mod.ts",
    sdk: "src/indexeddb/sdk/mod.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: {
    onlyBundle: [],
    onlyImport: [
      "@rdfjs/types",
      "@wazootech/sparql-engine",
      "@wazootech/worlds-sdk",
    ],
  },
});
