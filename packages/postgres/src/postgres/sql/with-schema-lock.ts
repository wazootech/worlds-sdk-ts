import type { PostgresSql } from "./postgres-sql.ts";

/** SCHEMA_LOCK is the advisory lock that table setup holds; any fixed number works. */
const SCHEMA_LOCK = 7_205_759_403;

/**
 * withSchemaLock runs `setup` in a transaction, one process at a time.
 * `CREATE … IF NOT EXISTS` fails with a duplicate key when two processes run it
 * at once on a database without the table.
 */
export async function withSchemaLock(
  sql: PostgresSql,
  setup: (tx: Pick<PostgresSql, "unsafe">) => Promise<void>,
): Promise<void> {
  await sql.begin(async (tx) => {
    await tx.unsafe(`SELECT pg_advisory_xact_lock(${SCHEMA_LOCK})`);
    await setup(tx);
  });
}
