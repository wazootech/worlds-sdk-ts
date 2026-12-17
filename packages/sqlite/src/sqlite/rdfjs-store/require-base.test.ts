import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { createRequire } from "node:module";
import { requireBase } from "@/sqlite/rdfjs-store/require-base.ts";

test("requireBase keeps a file: module URL", () => {
  const url = new URL("./require-base.ts", import.meta.url).href;
  assertEquals(requireBase(url), url);
});

test("requireBase gives a remote module a base createRequire accepts", () => {
  // 0.7.1 and 0.7.2 failed every default `new SqliteStore({ path })` when Deno
  // loaded them from https://jsr.io/..., because createRequire rejects that base.
  const base = requireBase(
    "https://esm.sh/@wazootech/worlds-sqlite/dist/index.js",
  );
  assertEquals(base.startsWith("file:"), true);
  const { DatabaseSync } = createRequire(base)(
    "node:sqlite",
  ) as typeof import("node:sqlite");
  assertEquals(typeof DatabaseSync, "function");
});
