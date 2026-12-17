import process from "node:process";

// The tests that cover each part of the source; the first match counts. Each change runs
// them all, and most start their own PGlite, so the whole suite would take too long.
const root = "src/postgres";
const suites = [
  [`${root}/rdfjs-store/`, [`${root}/rdfjs-store/`]],
  [`${root}/term/`, [`${root}/rdfjs-store/`]],
  [`${root}/search-index/`, [`${root}/search-index/`]],
  [`${root}/commit/postgres-rebuild.ts`, [`${root}/search-index/`]],
  [root, [`${root}/commit/`, `${root}/schema/`, `${root}/testing/`]],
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
    // The parity suite is one 35-second test, too slow to run for every change.
    command: `bun test --bail --timeout 120000 --path-ignore-patterns "**/parity-suite.test.ts" ${tests.join(" ")}`,
  },
  coverageAnalysis: "off",
  concurrency: 2,
  // Two test runs go at once, which is slower than the one Stryker times first. With
  // the usual limit (1.5 times), tests that were only slow counted as caught.
  timeoutFactor: 5,
  reporters: ["clear-text", "html"],
  thresholds: { break: null },
};
