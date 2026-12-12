import process from "node:process";

// The tests that cover each part of the source; the first match counts. Each change runs
// them all, and most start their own Workers runtime (miniflare), so the whole suite
// would take too long.
const root = "src/cloudflare";
const suites = [
  [
    `${root}/rdfjs-store/`,
    ["rdfjs-store/", "parity-suite.test.ts", "world-isolation.test.ts"],
  ],
  [`${root}/schema/`, ["schema/", "world-isolation.test.ts"]],
  [`${root}/commit/`, ["commit/"]],
  [`${root}/provenance/`, ["provenance/"]],
  [`${root}/inference/`, ["inference/"]],
  [`${root}/shacl/`, ["shacl/"]],
  [`${root}/search-index/`, ["search-index/", "world-fts-window.test.ts"]],
  [
    root,
    [
      "d1/",
      "quad-store/",
      "create-cloudflare-sdk.test.ts",
      "load-policy.test.ts",
      "purge-world.test.ts",
      "quad-key.test.ts",
      "smoke-query-miniflare.test.ts",
      "validate-world-id.test.ts",
      "world-isolation.test.ts",
    ],
  ],
];

const at = process.argv.findIndex((arg) => arg === "--mutate" || arg === "-m");
if (at === -1) {
  throw new Error("Name the files: bun run mutation --mutate <path>");
}
const files = process.argv[at + 1].split(",");
const tests = files.flatMap(
  (file) => suites.find(([start]) => file.startsWith(start))?.[1] ?? [],
);

export default {
  testRunner: "command",
  commandRunner: {
    // d1-default-batch-size writes thousands of quads in 11 seconds, too slow to run
    // for every change.
    command: [
      "bun test --bail --timeout 120000",
      '--path-ignore-patterns "**/d1-default-batch-size.test.ts"',
      ...tests.map((test) => `${root}/${test}`),
    ].join(" "),
  },
  coverageAnalysis: "off",
  // Stryker cannot rewrite a TypeScript 7 tsconfig, and the command runner needs
  // no rewrite, so point it at a file that does not exist (as worlds-sdk-ts does).
  tsconfigFile: "skip-tsconfig-rewrite",
  // This turns `i += size` into `i -= size`. A loop that fills a list then never ends, and
  // can use up the machine's memory before the time limit stops it.
  mutator: { excludedMutations: ["AssignmentOperator"] },
  concurrency: 2,
  // Two test runs go at once, which is slower than the one Stryker times first. With
  // the usual limit (1.5 times), tests that were only slow counted as caught.
  timeoutFactor: 5,
  reporters: ["clear-text", "html"],
  thresholds: { break: null },
};
