import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  importSpecifiers,
  readAliases,
  relatedTests,
  resolveImport,
} from "./imports.ts";

describe("importSpecifiers", () => {
  test("finds static, type-only, re-export, side-effect and dynamic imports", () => {
    const source = [
      'import { a } from "./a.ts";',
      'import type { B } from "@/b/mod.ts";',
      "import {",
      "  c,",
      "  d,",
      '} from "../c.ts";',
      'export * from "./e.ts";',
      'export { f } from "./f.ts";',
      'import "./side-effect.ts";',
      'const g = await import("./g.ts");',
      "export const h = 1;",
      'import x from "n3";',
    ].join("\n");
    assert.deepEqual(importSpecifiers(source).sort(), [
      "../c.ts",
      "./a.ts",
      "./e.ts",
      "./f.ts",
      "./g.ts",
      "./side-effect.ts",
      "@/b/mod.ts",
      "n3",
    ]);
  });
});

describe("readAliases", () => {
  test("reads tsconfig paths and normalizes the targets", () => {
    const tsconfig = JSON.stringify({
      compilerOptions: {
        paths: { "@/*": ["./src/*"], pkg: ["./src/mod.ts"] },
      },
    });
    assert.deepEqual(readAliases(tsconfig), [
      { pattern: "@/*", targets: ["src/*"] },
      { pattern: "pkg", targets: ["src/mod.ts"] },
    ]);
  });

  test("has no aliases without paths", () => {
    assert.deepEqual(readAliases(undefined), []);
    assert.deepEqual(readAliases("{}"), []);
  });
});

describe("resolveImport", () => {
  const files = new Set([
    "src/a.ts",
    "src/b/mod.ts",
    "src/c/index.ts",
    "src/x/y.ts",
    "src/mod.ts",
  ]);
  const exists = (file: string) => files.has(file);
  const aliases = [
    { pattern: "@/*", targets: ["src/*"] },
    { pattern: "pkg", targets: ["src/mod.ts"] },
    { pattern: "pkg/*", targets: ["src/*/mod.ts", "src/*.ts"] },
  ];
  const cases: [string, string, string | undefined][] = [
    ["./a.ts", "src/z.ts", "src/a.ts"],
    ["../a.ts", "src/x/y.ts", "src/a.ts"],
    ["./a", "src/z.ts", "src/a.ts"],
    ["./b", "src/z.ts", "src/b/mod.ts"],
    ["./c", "src/z.ts", "src/c/index.ts"],
    ["@/x/y.ts", "src/a.ts", "src/x/y.ts"],
    ["pkg", "src/a.ts", "src/mod.ts"],
    ["pkg/b", "src/a.ts", "src/b/mod.ts"],
    ["pkg/a", "src/z.ts", "src/a.ts"],
    ["n3", "src/a.ts", undefined],
    ["./missing.ts", "src/a.ts", undefined],
  ];
  for (const [spec, from, expected] of cases) {
    test(`${spec} from ${from}`, () => {
      assert.equal(resolveImport(spec, from, aliases, exists), expected);
    });
  }
});

describe("relatedTests", () => {
  const sources: Record<string, string> = {
    "src/a.ts": 'import { b } from "./b.ts";',
    "src/b.ts": "export const b = 1;",
    "src/c.ts": 'import { a } from "./a.ts";',
    "src/loop.ts": 'import "./loop2.ts";',
    "src/loop2.ts": 'import "./loop.ts";',
    "src/a.test.ts": 'import { a } from "./a.ts";',
    "src/c.test.ts": 'import { c } from "@/c.ts";',
    "src/loop.test.ts": 'import "./loop.ts";',
    "src/other.test.ts": 'import x from "n3";',
  };
  const read = (file: string) => sources[file];
  const tests = Object.keys(sources).filter((file) =>
    file.endsWith(".test.ts"),
  );
  const aliases = [{ pattern: "@/*", targets: ["src/*"] }];

  test("follows local imports through other files", () => {
    assert.deepEqual(relatedTests(["src/b.ts"], tests, read, aliases), [
      "src/a.test.ts",
      "src/c.test.ts",
    ]);
  });

  test("stops at the changed file it reaches first", () => {
    assert.deepEqual(relatedTests(["src/c.ts"], tests, read, aliases), [
      "src/c.test.ts",
    ]);
  });

  test("survives import cycles and finds nothing unrelated", () => {
    assert.deepEqual(relatedTests(["src/zzz.ts"], tests, read, aliases), []);
  });
});
