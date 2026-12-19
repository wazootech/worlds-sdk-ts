/**
 * PostgresSql is the minimal SQL surface the Worlds postgres backend needs.
 *
 * It is a structural subset of postgres.js's `Sql` (the production client),
 * so a real `postgres({...})` instance satisfies it directly; the PGlite
 * adapter (`createPGliteSql`) implements the same surface over
 * `@electric-sql/pglite` for tests and local development.
 *
 * The `begin` callback deliberately receives only `{ unsafe }` — postgres.js
 * transactions are `TransactionSql`, a narrower type that lacks `begin`/`end`
 * — so the interface stays assignable from both drivers.
 */
export interface PostgresSql {
  /**
   * unsafe runs a parameterized statement and returns its rows. Pass JSON as
   * text and cast it twice, `$1::text::json`: postgres.js encodes a parameter
   * typed `json` itself, so `$1::json` would turn the text into a JSON string.
   */
  unsafe<T>(query: string, params?: unknown[]): Promise<T[]>;

  /**
   * begin runs a callback inside one transaction (commit on resolve,
   * rollback on throw). The callback receives a transaction-scoped unsafe.
   */
  begin<T>(
    fn: (tx: {
      unsafe<T2>(query: string, params?: unknown[]): Promise<T2[]>;
    }) => Promise<T>,
  ): Promise<T>;

  /** end closes the underlying connection(s). */
  end(): Promise<void>;
}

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
