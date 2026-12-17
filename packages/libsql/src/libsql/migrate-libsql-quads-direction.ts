import { blobTextColumn } from "./libsql-text-column.ts";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { LibsqlConnectionDriver } from "./libsql-connection-driver.ts";
import { quadFromLibsqlRow } from "./libsql-quad-row.ts";
import type { LibsqlSchemaBuilder } from "./schema/libsql-schema-builder.ts";

const rdfDirLangStringIri =
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#dirLangString";

/**
 * migrateLibsqlQuadsDirection adds the o_dir column to a quads table created
 * before it existed, then restores the direction of rows already stored.
 */
export async function migrateLibsqlQuadsDirection(
  connection: LibsqlConnectionDriver,
  schemaBuilder: LibsqlSchemaBuilder,
): Promise<void> {
  const tableInfo = await connection.execute({
    sql: "PRAGMA table_info(quads)",
  });
  if (tableInfo.rows.some((row) => String(row.name) === "o_dir")) return;

  try {
    await connection.execute({
      sql: schemaBuilder.buildMigrateQuadsDirectionColumn(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.toLowerCase().includes("duplicate column")) throw error;
  }
  await backfillLibsqlQuadsDirection(connection);
}

/**
 * backfillLibsqlQuadsDirection recovers the direction of directional literals
 * stored without one. Such rows kept rdf:dirLangString as their datatype, and
 * their id (hashQuad) still covers the direction, so the direction whose
 * quad hashes to the stored id is the one that was written.
 */
export async function backfillLibsqlQuadsDirection(
  connection: LibsqlConnectionDriver,
): Promise<void> {
  const result = await connection.execute({
    sql: `SELECT id, ${blobTextColumn("s")}, s_type, ${blobTextColumn("p")}, ${blobTextColumn("o")}, o_type, o_datatype, o_lang, ${blobTextColumn("g")}, g_type FROM quads WHERE o_datatype = ? AND o_dir IS NULL`,
    args: [rdfDirLangStringIri],
  });
  for (const row of result.rows) {
    const direction = ["ltr", "rtl"].find(
      (candidate) =>
        hashQuad(quadFromLibsqlRow({ ...row, o_dir: candidate })) === row.id,
    );
    if (direction) {
      await connection.execute({
        sql: "UPDATE quads SET o_dir = ? WHERE id = ?",
        args: [direction, row.id],
      });
    }
  }
}
