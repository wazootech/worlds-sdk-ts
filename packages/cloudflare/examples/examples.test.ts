import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

function runExample(name: string): string[] {
  const script = fileURLToPath(new URL(`./${name}/main.ts`, import.meta.url));
  const output = execFileSync(process.execPath, [script], { encoding: "utf8" });
  return output.trim().split(/\r?\n/);
}

test("hello-world reads both names from D1 in SPARQL order", () => {
  assert.deepEqual(runExample("hello-world"), ["2", "Alice, Bob"]);
});

test("hybrid search finds a keyword and a synonym before querying the rider", () => {
  assert.deepEqual(runExample("hybrid-search"), [
    "hybrid",
    "mountain bike",
    "road bicycle",
    "https://example.org/bob",
  ]);
});
