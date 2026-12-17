/**
 * bun:sqlite leg of the runtime-portability suite — runs the shared
 * SqliteStore + SqliteConnectionDriver suite over bun:sqlite Database
 * handles under Bun (the runtime the AnySyncSqliteHandle seam exists for:
 * Bun 1.3.x does not resolve node:sqlite at all).
 *
 * This file is bun-only: tsconfig.json leaves it out of `bun check` (there are
 * no types here for `bun:sqlite`), and it is unreachable from any package
 * export. CI runs it on the pinned Bun 1.3.x job, and `bun test` also picks it
 * up in the main job.
 */
import { Database } from "bun:sqlite";
import { test } from "bun:test";
import { runCommitFaultSuite } from "./commit-fault-suite.ts";
import { runSqliteRuntimePortabilitySuite } from "./sqlite-runtime-portability-suite.ts";

const options = {
  label: "bun:sqlite",
  makeHandle: () => new Database(":memory:"),
  createHandleFromPath: (path: string) => new Database(path),
};
runSqliteRuntimePortabilitySuite(test, options);
runCommitFaultSuite(test, options);
