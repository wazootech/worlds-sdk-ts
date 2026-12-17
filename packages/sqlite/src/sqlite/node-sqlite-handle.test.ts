import assert from "node:assert/strict";
import { DatabaseSync, type DatabaseSyncOptions } from "node:sqlite";
import { test } from "node:test";
import { openWithExtensionFallback } from "./node-sqlite-handle.ts";

class RestrictedDatabase extends DatabaseSync {
  constructor(path: string, options?: DatabaseSyncOptions) {
    if (options?.allowExtension) throw new Error("Requires ffi access");
    if (path !== ":memory:") throw new Error("cannot open database");
    super(path);
  }
}

test("an extension permission error retries the same path without options", () => {
  const attempts: Array<[string, DatabaseSyncOptions | undefined]> = [];
  class RecordingDatabase extends RestrictedDatabase {
    constructor(path: string, options?: DatabaseSyncOptions) {
      attempts.push([path, options]);
      super(path, options);
    }
  }
  const db = openWithExtensionFallback(":memory:", RecordingDatabase);
  try {
    assert.deepEqual(attempts, [
      [":memory:", { allowExtension: true }],
      [":memory:", undefined],
    ]);
    db.exec("SELECT 1");
  } finally {
    db.close();
  }
});

test("a failed plain open reports its own error", () => {
  assert.throws(
    () => openWithExtensionFallback("unavailable", RestrictedDatabase),
    /cannot open database/,
  );
});
