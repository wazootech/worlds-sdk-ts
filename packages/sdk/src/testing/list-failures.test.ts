import { expect, test } from "bun:test";
import { listFailures } from "./list-failures.ts";

test("listFailures - names the case of every failure and skips passes", () => {
  const report = {
    ok: false,
    results: [
      { name: "first", ok: false, failures: ["lost a quad", "threw: no"] },
      { name: "second", ok: true, failures: [] },
      { name: "third", ok: false, failures: ["lost a chunk"] },
    ],
  };
  expect(listFailures(report)).toStrictEqual([
    "first: lost a quad",
    "first: threw: no",
    "third: lost a chunk",
  ]);
});
