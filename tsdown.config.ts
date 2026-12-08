import { defineConfig } from "tsdown";

// `@std/encoding` is bundled, because npm users can't install it from JSR. Every
// other package stays external, so an app loads one copy of each: two copies of
// `@wazootech/sparql-engine` can merge unrelated blank nodes in stored data. The
// build fails if either list changes. Update THIRD_PARTY_NOTICES.md together with
// `onlyBundle`, and `dependencies` in package.json together with `onlyImport`.

export default defineConfig({
  entry: {
    index: "src/mod.ts",
    "quad-store": "src/client/quad-store/mod.ts",
    "search-index": "src/client/search-index/mod.ts",
    "embedding-service": "src/client/search-index/embedding-service/mod.ts",
    "quad-chunker": "src/client/search-index/quad-chunker/mod.ts",
    "sparql-engine": "src/client/sparql-engine/mod.ts",
    rdfjs: "src/rdfjs/mod.ts",
    shacl: "src/shacl/mod.ts",
    memory: "src/memory/mod.ts",
    "ai-sdk": "src/ai-sdk/mod.ts",
    "tfjs-use": "src/tfjs-use/mod.ts",
    testing: "src/testing/mod.ts",
    "testing-model-fuzz": "src/testing/model-fuzz/mod.ts",
    wazoo: "src/wazoo/mod.ts",
  },
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  deps: {
    neverBundle: [/^node:/],
    onlyBundle: ["@std/encoding"],
    onlyImport: [
      "@rdfjs/types",
      "@tensorflow/tfjs",
      "@tensorflow/tfjs-backend-wasm",
      "@wazootech/sparql-engine",
      "@wazootech/worlds-client",
      "ai",
      "fast-check",
      "n3",
      "node:events",
      "node:fs",
      "node:path",
      "node:url",
      "rdf-validate-shacl",
      "re2js",
    ],
  },
});
