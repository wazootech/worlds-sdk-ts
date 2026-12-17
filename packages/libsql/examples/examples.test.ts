import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

test("hybrid search ranks the keyword hit first, finds a synonym and queries its rider", () => {
  const script = fileURLToPath(
    new URL("./hybrid-search/main.ts", import.meta.url),
  );
  const output = execFileSync(process.execPath, [script], { encoding: "utf8" });
  assert.deepEqual(output.trim().split(/\r?\n/), [
    "mountain bike",
    "road bicycle",
    "https://example.org/bob",
  ]);
});
