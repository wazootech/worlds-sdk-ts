import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  marker,
  nothingComment,
  renderComment,
  type MutationReport,
} from "./report.ts";
import { formatDuration, summaryLine, tally } from "./summary.ts";
import { countMutants, runConfig, testCommand } from "./stryker.ts";

function mutant(status: string, line: number, replacement = "false") {
  return {
    mutatorName: "ConditionalExpression",
    replacement,
    status,
    location: {
      start: { line, column: 5 },
      end: { line, column: 10 },
    },
  };
}

const report: MutationReport = {
  files: {
    "src/a.ts": {
      source: "line1\nif (a | b) {\n  x = `y`;\n}",
      mutants: [
        mutant("Killed", 2),
        mutant("Survived", 2, "a <b> | c"),
        mutant("Timeout", 2),
        mutant("RuntimeError", 2),
      ],
    },
  },
};

describe("report", () => {
  test("tally counts each status", () => {
    assert.deepEqual(Object.fromEntries(tally(report)), {
      Killed: 1,
      Survived: 1,
      Timeout: 1,
      RuntimeError: 1,
    });
  });

  test("formatDuration never shows 60 seconds", () => {
    assert.equal(formatDuration(59.6), "1m 0s");
    assert.equal(formatDuration(3), "0m 3s");
  });

  test("summaryLine gives counts and time", () => {
    assert.equal(
      summaryLine(report, 125.4),
      "4 mutants in 2m 5s: 1 killed, 1 survived, 1 timed out, 1 errors.",
    );
  });

  test("renderComment lists survivors with original and mutated code", () => {
    const body = renderComment(report, {
      seconds: 3,
      tests: ["src/a.test.ts"],
    });
    assert.ok(body.startsWith(`${marker}\n`));
    assert.ok(body.includes("Ran 1 related test files: `src/a.test.ts`."));
    assert.ok(
      body.includes(
        "| `src/a.ts:2` | ConditionalExpression | <code>a &#124; b</code> → <code>a &lt;b&gt; &#124; c</code> |",
      ),
      body,
    );
    assert.ok(!body.includes("Sampled"));
  });

  test("renderComment says when it fell back and sampled", () => {
    const empty: MutationReport = { files: {} };
    const body = renderComment(empty, {
      seconds: 1,
      tests: [],
      fallback: "no test file imports the changed files",
      sampledFrom: 640,
    });
    assert.ok(body.includes("Ran the full test suite: no test file imports"));
    assert.ok(body.includes("640 mutants were over the cap"));
    assert.ok(body.includes("No mutant survived."));
  });

  test("renderComment caps the survivor list", () => {
    const many: MutationReport = {
      files: {
        "src/a.ts": {
          source: "x\n".repeat(60),
          mutants: Array.from({ length: 55 }, (_, i) =>
            mutant("Survived", i + 1),
          ),
        },
      },
    };
    assert.ok(
      renderComment(many, { seconds: 1, tests: [] }).includes("And 5 more"),
    );
  });

  test("nothingComment carries the marker", () => {
    assert.ok(nothingComment().startsWith(marker));
  });
});

describe("stryker", () => {
  test("testCommand keeps the flags and marks files as paths", () => {
    assert.equal(
      testCommand("bun test --bail --timeout 120000", ["src/a.test.ts"]),
      "bun test --bail --timeout 120000 ./src/a.test.ts",
    );
    assert.equal(testCommand("bun test --bail", []), "bun test --bail");
  });

  test("runConfig overrides mutate, command, incremental and reporters", () => {
    const base = {
      $schema: "./schema.json",
      mutate: ["src/**/*.ts"],
      commandRunner: { command: "bun test --bail" },
      concurrency: 2,
    };
    const changed = new Map([["src/a.ts", [{ start: 3, end: 4 }]]]);
    const config = runConfig(base, {
      changed,
      tests: ["src/a.test.ts"],
      out: "reports/mutation-pr",
    });
    assert.equal(config.$schema, undefined);
    assert.equal(config.concurrency, 2);
    assert.deepEqual(config.mutate, ["src/a.ts:3-4"]);
    assert.equal(
      config.commandRunner.command,
      "bun test --bail ./src/a.test.ts",
    );
    assert.equal(config.incremental, true);
    assert.deepEqual(config.jsonReporter, {
      fileName: "reports/mutation-pr/mutation.json",
    });
    const dry = runConfig(base, {
      changed,
      tests: [],
      out: "r",
      dryRunOnly: true,
    });
    assert.equal(dry.incremental, false);
    assert.deepEqual(dry.reporters, []);
  });

  test("countMutants reads Stryker's log", () => {
    const log =
      "INFO Instrumenter Instrumented 3 source file(s) with 412 mutant(s)";
    assert.equal(countMutants(log), 412);
    assert.equal(countMutants("nothing"), undefined);
  });
});
