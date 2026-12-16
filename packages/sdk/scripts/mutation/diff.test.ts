import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { globToRegExp, mutableFiles, parseDiff, testFile } from "./diff.ts";
import { countLines, inScope, sampleLines, toMutate } from "./ranges.ts";

const diff = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -3 +3 @@ export function a() {",
  "-  return 1;",
  "+  return 2;",
  "@@ -10,2 +10,0 @@",
  "-gone",
  "-gone",
  "@@ -20,0 +19,3 @@",
  "+one",
  "+two",
  "+three",
  "diff --git a/src/old.ts b/src/old.ts",
  "deleted file mode 100644",
  "--- a/src/old.ts",
  "+++ /dev/null",
  "@@ -1,2 +0,0 @@",
  "-x",
  "-y",
  "diff --git a/src/only-deletes.ts b/src/only-deletes.ts",
  "--- a/src/only-deletes.ts",
  "+++ b/src/only-deletes.ts",
  "@@ -4 +3,0 @@",
  "-z",
].join("\n");

describe("parseDiff", () => {
  test("keeps added and changed lines, not deletions", () => {
    assert.deepEqual(
      parseDiff(diff),
      new Map([
        [
          "src/a.ts",
          [
            { start: 3, end: 3 },
            { start: 19, end: 21 },
          ],
        ],
      ]),
    );
  });

  test("reads Windows line endings", () => {
    assert.deepEqual(
      parseDiff("+++ b/src/b.ts\r\n@@ -1 +1,2 @@\r\n+a\r\n+b\r\n"),
      new Map([["src/b.ts", [{ start: 1, end: 2 }]]]),
    );
  });

  test("reads a new file", () => {
    const added = "--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1,5 @@\n";
    assert.deepEqual(parseDiff(added).get("src/new.ts"), [
      { start: 1, end: 5 },
    ]);
  });
});

describe("globToRegExp", () => {
  const cases: [string, string, boolean][] = [
    ["src/**/*.ts", "src/a.ts", true],
    ["src/**/*.ts", "src/x/y/a.ts", true],
    ["src/**/*.ts", "src/a.tsx", false],
    ["src/**/*.ts", "scripts/a.ts", false],
    ["src/testing/**", "src/testing/x/y.ts", true],
    ["src/testing/**", "src/testing.ts", false],
    ["src/*.ts", "src/x/a.ts", false],
    ["src/?.ts", "src/a.ts", true],
    ["src/a.b.ts", "src/aXb.ts", false],
  ];
  for (const [glob, file, expected] of cases) {
    test(`${glob} ${expected ? "matches" : "skips"} ${file}`, () => {
      assert.equal(globToRegExp(glob).test(file), expected);
    });
  }
});

describe("mutableFiles", () => {
  const range = [{ start: 1, end: 1 }];
  const changed = new Map(
    [
      "src/a.ts",
      "src/a.test.ts",
      "src/testing/fake.ts",
      "src/x.fake.ts",
      "scripts/b.ts",
      "src/c.js",
    ].map((file) => [file, range]),
  );

  test("applies the Stryker patterns and drops tests and non-TypeScript", () => {
    const patterns = ["src/**/*.ts", "!src/testing/**", "!src/**/*.fake.ts"];
    assert.deepEqual([...mutableFiles(changed, patterns).keys()], ["src/a.ts"]);
  });

  test("needs a plain pattern to match", () => {
    assert.equal(mutableFiles(changed, ["!src/testing/**"]).size, 0);
  });
});

describe("testFile", () => {
  test("matches what bun test runs", () => {
    for (const file of ["a.test.ts", "a_test.ts", "a.spec.js", "a.test.mts"]) {
      assert.ok(testFile.test(file), file);
    }
    for (const file of ["a.ts", "test.ts", "a.testing.ts"]) {
      assert.ok(!testFile.test(file), file);
    }
  });
});

describe("ranges", () => {
  const changed = new Map([
    ["src/a.ts", [{ start: 1, end: 4 }]],
    ["src/b.ts", [{ start: 10, end: 13 }]],
  ]);

  test("countLines adds every range", () => {
    assert.equal(countLines(changed), 8);
  });

  test("toMutate writes Stryker's form", () => {
    assert.deepEqual(toMutate(changed), ["src/a.ts:1-4", "src/b.ts:10-13"]);
  });

  test("sampleLines spreads the kept lines across files", () => {
    assert.deepEqual(
      sampleLines(changed, 4),
      new Map([
        [
          "src/a.ts",
          [
            { start: 1, end: 1 },
            { start: 3, end: 3 },
          ],
        ],
        [
          "src/b.ts",
          [
            { start: 10, end: 10 },
            { start: 12, end: 12 },
          ],
        ],
      ]),
    );
  });

  test("sampleLines merges neighbours", () => {
    assert.deepEqual(
      sampleLines(new Map([["src/a.ts", [{ start: 1, end: 3 }]]]), 2),
      new Map([["src/a.ts", [{ start: 1, end: 2 }]]]),
    );
  });

  test("sampleLines keeps a small change whole", () => {
    assert.equal(sampleLines(changed, 8), changed);
  });
});

describe("inScope", () => {
  const at = (start: number, end: number) => ({
    mutatorName: "M",
    status: "Survived",
    location: {
      start: { line: start, column: 1 },
      end: { line: end, column: 2 },
    },
  });
  const report = {
    files: {
      "src/a.ts": { source: "", mutants: [at(2, 2), at(5, 5), at(3, 6)] },
      "src/b.ts": { source: "", mutants: [at(1, 1)] },
    },
  };

  test("keeps the mutants wholly inside the ranges", () => {
    const changed = new Map([
      [
        "src/a.ts",
        [
          { start: 1, end: 3 },
          { start: 5, end: 5 },
        ],
      ],
    ]);
    const kept = inScope(report, changed);
    assert.deepEqual(Object.keys(kept.files), ["src/a.ts"]);
    assert.deepEqual(kept.files["src/a.ts"].mutants, [at(2, 2), at(5, 5)]);
  });
});
