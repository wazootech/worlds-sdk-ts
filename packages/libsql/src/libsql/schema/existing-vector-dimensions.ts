import type { Client as LibsqlClient } from "@libsql/client";

/**
 * existingVectorDimensions returns the vector width of an existing `chunks`
 * table, read from its `F32_BLOB(n)` column, or undefined when the database
 * has no chunks table yet. A table's width cannot change once created, so a
 * database made with an older default keeps working under a new one.
 */
export async function existingVectorDimensions(
  client: LibsqlClient,
): Promise<number | undefined> {
  const result = await client.execute(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chunks'",
  );
  const sql = result.rows[0]?.["sql"];
  const match = typeof sql === "string" ? /F32_BLOB\((\d+)\)/i.exec(sql) : null;
  return match ? Number(match[1]) : undefined;
}
