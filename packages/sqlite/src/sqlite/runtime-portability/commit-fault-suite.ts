/**
 * CommitFaultSuite checks that a failed COMMIT reaches the caller as itself,
 * on any synchronous SQLite handle. The fault handle ends the transaction and
 * then throws from COMMIT, so the ROLLBACK that follows fails too ("no
 * transaction is active"); that second error must not replace the first.
 *
 * Like the runtime-portability suite, it registers tests through an injected
 * registrar and asserts with node:assert, so it runs on node:sqlite and
 * bun:sqlite alike.
 */
import { strict as assert } from "node:assert/strict";
import { DataFactory } from "n3";
import type { AnySyncSqliteHandle } from "@/sqlite/any-sync-sqlite-handle.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";
import { SqliteConnectionDriver } from "@/sqlite/sqlite-connection-driver.ts";
import type {
  SqlitePortabilityTestRegistrar,
  SqliteRuntimePortabilitySuiteOptions,
} from "./sqlite-runtime-portability-suite.ts";

const { namedNode, literal, quad } = DataFactory;

const COMMIT_FAILURE = /simulated COMMIT failure/;

/**
 * failingCommit wraps `handle` so that COMMIT rolls the transaction back and
 * throws, as a COMMIT that fails after SQLite already ended the transaction
 * does.
 */
function failingCommit(handle: AnySyncSqliteHandle): AnySyncSqliteHandle {
  return {
    exec(sql) {
      if (sql !== "COMMIT") return handle.exec(sql);
      handle.exec("ROLLBACK");
      throw new Error("simulated COMMIT failure");
    },
    prepare: (sql) => handle.prepare(sql),
    close: () => handle.close(),
  };
}

const CREATE = { sql: "CREATE TABLE t (v TEXT)" };
const INSERT = { sql: "INSERT INTO t (v) VALUES (?)", args: ["x"] };

/** runCommitFaultSuite registers the COMMIT-fault cases for one runtime. */
export function runCommitFaultSuite(
  test: SqlitePortabilityTestRegistrar,
  options: SqliteRuntimePortabilitySuiteOptions,
): void {
  const { label } = options;
  const driver = () => {
    const handle = options.makeHandle();
    handle.exec(CREATE.sql);
    return new SqliteConnectionDriver(failingCommit(handle));
  };

  test(`${label} driver.batch - a failed COMMIT rejects with its own error`, async () => {
    await assert.rejects(() => driver().batch([INSERT]), COMMIT_FAILURE);
  });

  test(`${label} driver.transaction - a failed COMMIT rejects with its own error`, async () => {
    const connection = driver();
    const run = connection.transaction((tx) => tx.execute(INSERT));
    await assert.rejects(() => run, COMMIT_FAILURE);
  });

  test(`${label} SqliteStore - a failed COMMIT rejects with its own error`, async () => {
    const store = new SqliteStore({
      path: ":memory:",
      createHandle: (path) => failingCommit(options.createHandleFromPath(path)),
    });
    const txn = store.createTransaction();
    txn.add(quad(namedNode("urn:a"), namedNode("urn:b"), literal("c")));
    await assert.rejects(() => txn.commit(), COMMIT_FAILURE);
    assert.equal(store.size, 0);
    store.close();
  });
}
