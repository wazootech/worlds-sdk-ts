import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { SqliteStore } from "./sqlite-store.ts";

test("a path-only SqliteStore permits extensions when SQLite supports them", () => {
  const store = new SqliteStore({ path: ":memory:" });
  try {
    const db = store.db;
    assert.ok(db instanceof DatabaseSync);
    const row = db
      .prepare(
        "SELECT sqlite_compileoption_used('OMIT_LOAD_EXTENSION') AS omitted",
      )
      .get();
    if (!row?.omitted) db.enableLoadExtension(true);
  } finally {
    store.close();
  }
});
