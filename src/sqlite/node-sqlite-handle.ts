import { createRequire } from "node:module";
import type { AnySyncSqliteHandle } from "./any-sync-sqlite-handle.ts";
import { requireBase } from "./rdfjs-store/require-base.ts";

/**
 * createNodeSqliteHandle opens the default handle for SqliteStore and
 * createSqliteWorldsSdk. Resolve node:sqlite only when neither a handle nor
 * a factory was supplied, so runtimes without the builtin can inject one.
 */
export function createNodeSqliteHandle(path: string): AnySyncSqliteHandle {
  const { DatabaseSync } = createRequire(requireBase(import.meta.url))(
    "node:sqlite",
  ) as typeof import("node:sqlite");
  return openWithExtensionFallback(path, DatabaseSync);
}

/** openWithExtensionFallback retries without extension support when the runtime refuses it. */
export function openWithExtensionFallback(
  path: string,
  DatabaseSync: typeof import("node:sqlite").DatabaseSync,
): AnySyncSqliteHandle {
  try {
    return new DatabaseSync(path, { allowExtension: true });
  } catch {
    // Deno can deny FFI and Bun can lack extension support. Let a plain open
    // report any underlying database error.
    return new DatabaseSync(path);
  }
}
