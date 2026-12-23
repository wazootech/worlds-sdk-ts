import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

/** addColumnSql is the statement that adds a nullable column. */
export function addColumnSql(table: string, column: string): string {
  return `ALTER TABLE ${table} ADD COLUMN ${column} TEXT`;
}

/**
 * ensureColumn adds a nullable column to a table created before the column
 * existed. Existing rows read NULL. It is idempotent, so every ensureSchema can
 * run it.
 *
 * SQLite has no ADD COLUMN IF NOT EXISTS, so it looks first. If another
 * isolate adds the column between the look and the ALTER, the ALTER fails
 * with "duplicate column name"; the second look then finds the column.
 */
export async function ensureColumn(
  connection: D1ConnectionDriver,
  table: string,
  column: string,
): Promise<void> {
  if (await hasColumn(connection, table, column)) return;
  try {
    await connection.execute({ sql: addColumnSql(table, column) });
  } catch (error) {
    if (!(await hasColumn(connection, table, column))) throw error;
  }
}

async function hasColumn(
  connection: D1ConnectionDriver,
  table: string,
  column: string,
): Promise<boolean> {
  const { rows } = await connection.execute({
    sql: `SELECT name FROM pragma_table_info('${table}') WHERE name = ?`,
    args: [column],
  });
  return rows.length > 0;
}
