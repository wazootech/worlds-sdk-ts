import type { AnySyncSqliteHandle } from "./any-sync-sqlite-handle.ts";

/**
 * rollbackAfter rolls back the open transaction on `db` after `error` ended a
 * write, and returns `error` for the caller to throw. A ROLLBACK that fails as
 * well, for example because a failed COMMIT already ended the transaction, is
 * ignored: the caller needs the error that caused the failure, not that one.
 */
export function rollbackAfter(
  db: AnySyncSqliteHandle,
  error: unknown,
): unknown {
  try {
    db.exec("ROLLBACK");
  } catch {
    // The transaction is already over; `error` says why.
  }
  return error;
}
