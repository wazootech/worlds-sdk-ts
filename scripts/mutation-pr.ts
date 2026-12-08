// Mutation testing for one pull request: Stryker mutates only the source lines the
// pull request changed and runs only the tests that import those files. It writes a
// comment for the workflow to post and never fails because a mutant survived.
//
//   bun scripts/mutation-pr.ts [--base origin/main]
//
// See wazootech/workspace#103.
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fingerprint, keepIfValid } from "./mutation/incremental.ts";
import { countLines, inScope, sampleLines } from "./mutation/ranges.ts";
import {
  nothingComment,
  renderComment,
  type MutationReport,
  type RunFacts,
} from "./mutation/report.ts";
import { findScope } from "./mutation/scope.ts";
import { summaryLine } from "./mutation/summary.ts";
import {
  countMutants,
  countReused,
  incrementalFile,
  runStryker,
  type RunPlan,
  type StrykerConfig,
} from "./mutation/stryker.ts";

/** maxMutants is the most mutants one run tests; above it, the lines are sampled. */
const maxMutants = 300;
/** Below this many changed lines, a run stays under the cap without counting first. */
const countAbove = 100;

const cwd = process.cwd();
const at = process.argv.indexOf("--base");
const base = at === -1 ? "origin/main" : process.argv[at + 1];
const out = "reports/mutation-pr";
mkdirSync(join(cwd, out), { recursive: true });
const comment = join(cwd, out, "comment.md");
const config = JSON.parse(
  readFileSync(join(cwd, "stryker.config.json"), "utf8"),
) as StrykerConfig;

const scope = findScope(cwd, base, config.mutate);
if (scope.changed.size === 0) {
  console.log(
    `Nothing to mutate: no source lines Stryker mutates changed since ${base}.`,
  );
  writeFileSync(comment, nothingComment());
  process.exit(0);
}

const lines = countLines(scope.changed);
console.log(
  `Changed lines to mutate: ${lines} in ${scope.changed.size} files.`,
);
console.log(
  scope.fallback
    ? `Tests: the full suite, because ${scope.fallback}.`
    : `Tests: ${scope.tests.join(", ")}`,
);

const plan: RunPlan = { changed: scope.changed, tests: scope.tests, out };
const facts: RunFacts = {
  seconds: 0,
  tests: scope.tests,
  fallback: scope.fallback,
};
const key = fingerprint(cwd, [...scope.changed.keys()]);
console.log(
  keepIfValid(cwd, incrementalFile, key)
    ? "Incremental: reusing results saved with the same tests and sources."
    : "Incremental: no saved results match these tests and sources.",
);
if (lines > countAbove) {
  const count = countMutants(
    (await runStryker(cwd, config, { ...plan, dryRunOnly: true })).output,
  );
  if (count !== undefined && count > maxMutants) {
    plan.changed = sampleLines(
      scope.changed,
      Math.floor((lines * maxMutants) / count),
    );
    facts.sampledFrom = count;
    console.log(`Sampling: ${count} mutants is over the cap of ${maxMutants}.`);
  }
}

const run = await runStryker(cwd, config, plan);
facts.seconds = run.seconds;
facts.reused = countReused(run.output);
const report = inScope(
  JSON.parse(
    readFileSync(join(cwd, out, "mutation.json"), "utf8"),
  ) as MutationReport,
  plan.changed,
);
const body = renderComment(report, facts);
writeFileSync(comment, body);
console.log(summaryLine(report, facts.seconds));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
}
