import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { withSchemaLock } from "@/postgres/sql/with-schema-lock.ts";
import { quoteFtsLanguage } from "@/postgres/schema/postgres-schema-builder.ts";

/** ensureChunksTable creates the search chunks table and its indexes if they are missing. */
export async function ensureChunksTable(
  sql: PostgresSql,
  table: string,
  vectorDimensions: number,
  language: string,
): Promise<void> {
  const ftsLanguage = quoteFtsLanguage(language);
  await withSchemaLock(sql, async (tx) => {
    await tx.unsafe("CREATE EXTENSION IF NOT EXISTS vector");
    await tx.unsafe(
      `CREATE TABLE IF NOT EXISTS ${table} (` +
        "id TEXT PRIMARY KEY," +
        "graph TEXT NOT NULL," +
        "subject TEXT NOT NULL," +
        "predicate TEXT NOT NULL," +
        "text TEXT NOT NULL," +
        `embedding vector(${vectorDimensions}),` +
        `tsv tsvector GENERATED ALWAYS AS (to_tsvector(${ftsLanguage}, text)) STORED` +
        ")",
    );
    await tx.unsafe(
      `CREATE INDEX IF NOT EXISTS idx_${table}_embedding ` +
        `ON ${table} USING hnsw (embedding vector_cosine_ops)`,
    );
    await tx.unsafe(
      `CREATE INDEX IF NOT EXISTS idx_${table}_tsv ON ${table} USING gin (tsv)`,
    );
  });
}
