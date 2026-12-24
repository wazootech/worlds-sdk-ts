/**
 * D1PreparedStatementLike is the minimal D1 prepared-statement surface the
 * driver uses (prepare → bind → all/first/run). Miniflare's real D1 binding
 * satisfies it structurally, so tests run against the actual binding.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{
    results: T[];
    meta?: { size_after?: number };
  }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
}

/**
 * D1DatabaseLike is the minimal D1 binding surface the driver uses:
 * prepare, batch (atomic multi-statement transaction), and exec (DDL).
 */
export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
  /** D1 reports a count and duration here; nothing reads them. */
  exec(sql: string): Promise<unknown>;
}

/**
 * D1Statement is a single parameterized SQL statement with `?` placeholders.
 */
export interface D1Statement {
  sql: string;
  args?: unknown[];
}

/**
 * D1Result is the outcome of executing a single statement.
 */
export interface D1Result<Row = Record<string, unknown>> {
  rows: Row[];

  /** databaseBytes is the size of the database afterwards, if D1 reports it. */
  databaseBytes?: number;
}

/**
 * D1ConnectionDriver adapts a D1 binding (miniflare or a real Worker binding)
 * to the uniform execute/batch/exec surface used by the D1 stores. D1 has no
 * interactive transactions: the atomic unit is one `db.batch()` call, which
 * runs its statements sequentially in a transaction and rolls back the whole
 * sequence on any failure.
 */
export interface D1ConnectionDriverOptions {
  worldId?: string;
}

export class D1ConnectionDriver {
  public readonly worldId?: string;

  /**
   * worldIndexed says that setup found all the world indexes, so queries can be
   * written for them. Without that, they read what they did before the indexes.
   */
  public worldIndexed = false;

  public constructor(
    private readonly database: D1DatabaseLike,
    options?: D1ConnectionDriverOptions,
  ) {
    this.worldId = options?.worldId;
  }

  /**
   * execute runs a single parameterized statement and returns its rows.
   */
  public async execute<Row = Record<string, unknown>>(
    statement: D1Statement,
  ): Promise<D1Result<Row>> {
    let prepared = this.database.prepare(statement.sql);
    if (statement.args && statement.args.length > 0) {
      prepared = prepared.bind(...statement.args);
    }
    const result = await prepared.all<Row>();
    const databaseBytes = result.meta?.size_after;
    return {
      rows: result.results,
      ...(databaseBytes === undefined ? {} : { databaseBytes }),
    };
  }

  /**
   * batch runs multiple statements atomically in one D1 batch transaction.
   */
  public async batch(statements: readonly D1Statement[]): Promise<void> {
    if (statements.length === 0) {
      return;
    }
    const prepared = statements.map((statement) => {
      let preparedStatement = this.database.prepare(statement.sql);
      if (statement.args && statement.args.length > 0) {
        preparedStatement = preparedStatement.bind(...statement.args);
      }
      return preparedStatement;
    });
    await this.database.batch(prepared);
  }

  /**
   * exec runs a multi-statement DDL/migration string (no bound parameters).
   *
   * D1's script executor splits the input on newlines — each statement must
   * therefore be single-line, and statements are separated by newlines. For
   * individual statements with internal formatting (e.g. shared sql-core DDL),
   * prefer execute() instead.
   */
  public async exec(sql: string): Promise<void> {
    await this.database.exec(sql);
  }
}
