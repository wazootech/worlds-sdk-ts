import assert from "node:assert/strict";
import test from "node:test";
import type { ToolSet } from "ai";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import {
  createAdministrativeTools,
  createIngestTools,
  createRecallTools,
  createTools,
} from "../src/mod.ts";

const client = {} as WorldsSdkInterface;

// Each factory's result goes straight into `tools:` without a spread. This
// fails to typecheck if a result type is an interface, which has no index
// signature and so is not assignable to `ToolSet`.
test("every tool factory result is a ToolSet", () => {
  const sets: ToolSet[] = [
    createTools({ client }),
    createRecallTools({ client }),
    createIngestTools({ client }),
    createAdministrativeTools({ client }),
  ];
  for (const set of sets) {
    assert.ok(Object.keys(set).includes("executeSparql"));
  }
});
