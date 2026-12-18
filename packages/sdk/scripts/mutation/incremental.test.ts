import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import process from "node:process";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { runTool } from "../../../../scripts/run-tool.ts";
import { fingerprint, keepIfValid } from "./incremental.ts";
import { countReused } from "./stryker.ts";

describe("keepIfValid", () => {
  const dir = mkdtempSync(join(tmpdir(), "mutation-pr-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const results = join(dir, "inc.json");

  test("drops results with no recorded key, then records one", () => {
    writeFileSync(results, "{}");
    assert.equal(keepIfValid(dir, "inc.json", "k1"), false);
    assert.equal(existsSync(results), false);
    assert.equal(readFileSync(`${results}.key`, "utf8"), "k1\n");
  });

  test("keeps results saved under the same key", () => {
    writeFileSync(results, "{}");
    assert.equal(keepIfValid(dir, "inc.json", "k1"), true);
    assert.equal(existsSync(results), true);
  });

  test("drops results saved under another key", () => {
    assert.equal(keepIfValid(dir, "inc.json", "k2"), false);
    assert.equal(existsSync(results), false);
  });
});

/**
 * tracked says whether Git tracks package.json here. It does not in Stryker's
 * sandbox, a gitignored copy of the checkout, where fingerprint sees no files.
 */
function tracked(cwd: string): boolean {
  try {
    return runTool(cwd, "git", ["ls-files", "--", "package.json"]) !== "";
  } catch {
    return false;
  }
}

describe("fingerprint", { skip: !tracked(process.cwd()) }, () => {
  const cwd = process.cwd();
  const all = fingerprint(cwd, []);

  test("is stable", () => {
    assert.equal(fingerprint(cwd, []), all);
  });

  test("leaves out the mutated files", () => {
    assert.notEqual(fingerprint(cwd, ["package.json"]), all);
  });
});

describe("countReused", () => {
  test("reads Stryker's incremental log", () => {
    assert.equal(
      countReused("Result:\t\t7 of 11 mutant result(s) are reused."),
      7,
    );
    assert.equal(countReused("no incremental file"), undefined);
  });
});
