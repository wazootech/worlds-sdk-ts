/**
 * SQLITE_QUADS_TABLE_DDL creates the quads table: term-keyed rows with a
 * lossless JSON payload and `quad_id`, the content hash provenance reads. It
 * is the one source of this DDL for SqliteStore and SqliteSchemaBuilder.
 */
export const SQLITE_QUADS_TABLE_DDL = `CREATE TABLE IF NOT EXISTS quads (
    skey TEXT NOT NULL,
    pkey TEXT NOT NULL,
    okey TEXT NOT NULL,
    gkey TEXT NOT NULL,
    payload TEXT NOT NULL,
    quad_id TEXT,
    PRIMARY KEY (skey, pkey, okey, gkey)
  ) STRICT`;

/** SQLITE_QUADS_INDEXES are the quads table's term-key indexes. */
export const SQLITE_QUADS_INDEXES = [
  // Bound terms and graph come first. The remaining keys follow page order.
  "CREATE INDEX IF NOT EXISTS idx_quads_pogs ON quads (pkey, okey, gkey, skey)",
  "CREATE INDEX IF NOT EXISTS idx_quads_pgso ON quads (pkey, gkey, skey, okey)",
  "CREATE INDEX IF NOT EXISTS idx_quads_ogsp ON quads (okey, gkey, skey, pkey)",
  "CREATE INDEX IF NOT EXISTS idx_quads_gkey ON quads (gkey)",
];

/** SQLITE_QUAD_ID_INDEX indexes `quad_id`; it is created once an older table has the column. */
export const SQLITE_QUAD_ID_INDEX =
  "CREATE INDEX IF NOT EXISTS idx_quads_quad_id ON quads (quad_id)";
