import { OLD_SHAPES_GRAPH } from "@/cloudflare/shacl/shapes-graph.ts";
import { buildChunksQuadIdIndex } from "@wazootech/worlds-sqlite/sql-core";
import { buildWorldVersionsTable } from "@/cloudflare/commit/world-version.ts";
import { buildProvenanceTable } from "@wazootech/worlds-sqlite/sql-core";
import { D1_WORLD_INDEXES } from "@/cloudflare/schema/d1-world-indexes.ts";
import { validateWorldId } from "@/cloudflare/validate-world-id.ts";

/** Maximum embedding dimensions accepted by D1SchemaBuilder (Vectorize cap: 1536 float32). */
const D1_MAX_VECTOR_DIMENSIONS = 1536;

/**
 * D1SchemaBuilder exposes DDL helpers bound to a single vector dimension for
 * D1 schema initialization. It mirrors the libsql reference shape (10-column
 * `quads` table + 7 covering indexes + `chunks` + FTS5 external-content
 * `chunks_fts`) but D1-safe: no loadable extensions, so the `chunks.vector`
 * column stays a plain `F32_BLOB(dim)` and the vector signal lives outside
 * D1 (Vectorize). FTS5 external-content tables and sync triggers are
 * supported on D1.
 */
export interface D1SchemaBuilderOptions {
  worldId?: string;

  /** provenance adds the `provenance` table; an existing database gains it on the next ensureSchema. */
  provenance?: boolean;
}

export class D1SchemaBuilder {
  public readonly vectorDimensions: number;
  public readonly worldId?: string;
  public readonly provenance: boolean;

  public constructor(
    vectorDimensions: number,
    options?: D1SchemaBuilderOptions,
  ) {
    validateWorldId(options?.worldId, "D1SchemaBuilder");
    const dimensions = Math.floor(Number(vectorDimensions));
    if (
      !Number.isFinite(dimensions) ||
      dimensions < 1 ||
      dimensions > D1_MAX_VECTOR_DIMENSIONS
    ) {
      throw new Error(
        `vectorDimensions must be a finite integer in [1, ${D1_MAX_VECTOR_DIMENSIONS}], received: ${String(
          vectorDimensions,
        )}`,
      );
    }
    this.vectorDimensions = dimensions;
    this.worldId = options?.worldId;
    this.provenance = options?.provenance ?? false;
  }

  /**
   * buildTables returns the idempotent DDL that creates the quads and chunks
   * tables in dependency order, and the table that counts each world's writes.
   */
  public buildTables(): string[] {
    return [
      this.buildD1QuadsTable(),
      this.buildD1ChunksTable(),
      buildWorldVersionsTable(),
      ...(this.provenance ? buildProvenanceTable(this.worldId) : []),
    ];
  }

  /**
   * buildIndexes returns DDL for 7 covering composite indexes on the quads table
   * (six subject-predicate-object-graph index orders + GPSO for graph-scoped access) enabling any quad pattern
   * to be resolved via a single index seek. A database that worlds share also gets a
   * small index of SHACL shapes by world, because every write reads them, and the
   * D1_WORLD_INDEXES.
   */
  public buildIndexes(): string[] {
    return [
      "CREATE INDEX IF NOT EXISTS idx_quads_spog ON quads(s, p, o, g)",
      "CREATE INDEX IF NOT EXISTS idx_quads_sopg ON quads(s, o, p, g)",
      "CREATE INDEX IF NOT EXISTS idx_quads_pso ON quads(p, s, o)",
      "CREATE INDEX IF NOT EXISTS idx_quads_pos ON quads(p, o, s)",
      "CREATE INDEX IF NOT EXISTS idx_quads_ospg ON quads(o, s, p, g)",
      "CREATE INDEX IF NOT EXISTS idx_quads_opsg ON quads(o, p, s, g)",
      "CREATE INDEX IF NOT EXISTS idx_quads_gpso ON quads(g, p, s, o)",
      ...(this.worldId
        ? [
            `CREATE INDEX IF NOT EXISTS idx_quads_shapes ON quads(world_id) WHERE g = '${OLD_SHAPES_GRAPH}'`,
            ...this.buildWorldIndexes(),
          ]
        : []),
    ];
  }

  /** buildWorldIndexes returns the indexes that setup can leave out, if the database is shared. */
  public buildWorldIndexes(): string[] {
    return this.worldId ? D1_WORLD_INDEXES : [];
  }

  /**
   * buildD1QuadsTable creates the quads table. `derived` is 0 for an asserted
   * quad and 1 for a quad materialized by inference; a quad that is both
   * asserted and derived is stored once, as asserted. `o_direction` is the
   * base direction of an RDF 1.2 literal ("ltr" or "rtl"), NULL for none.
   */
  public buildD1QuadsTable(): string {
    // In a shared database quad_id is a hash of the quad alone, so two worlds
    // holding the same triple would share one row. Scope the key by world.
    return `CREATE TABLE IF NOT EXISTS quads (quad_id TEXT${
      this.worldId ? "" : " PRIMARY KEY"
    }, s TEXT NOT NULL, s_type TEXT NOT NULL, p TEXT NOT NULL, o TEXT NOT NULL, o_type TEXT NOT NULL, o_datatype TEXT, o_lang TEXT, o_direction TEXT, g TEXT NOT NULL, g_type TEXT NOT NULL, derived INTEGER NOT NULL DEFAULT 0${
      this.worldId
        ? ", world_id TEXT NOT NULL, PRIMARY KEY (world_id, quad_id)"
        : ""
    })`;
  }

  public buildD1ChunksTable(): string {
    return `CREATE TABLE IF NOT EXISTS chunks (chunk_id INTEGER PRIMARY KEY AUTOINCREMENT, quad_id TEXT NOT NULL, subject TEXT NOT NULL, predicate TEXT NOT NULL, graph TEXT NOT NULL, value TEXT NOT NULL, fts_value TEXT NOT NULL, vector F32_BLOB(${this.vectorDimensions})${
      this.worldId ? ", world_id TEXT NOT NULL" : ""
    })`;
  }

  public buildD1ChunksQuadIdIndex(): string {
    return buildChunksQuadIdIndex();
  }

  public buildD1ChunksFtsTable(): string {
    return `CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      fts_value,
      content='chunks',
      content_rowid='chunk_id'
    )`;
  }

  public buildD1ChunksTriggers(): string[] {
    return [
      `CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
        INSERT INTO chunks_fts(rowid, fts_value) VALUES (new.chunk_id, new.fts_value);
      END;`,
      `CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
        INSERT INTO chunks_fts(chunks_fts, rowid, fts_value) VALUES('delete', old.chunk_id, old.fts_value);
      END;`,
    ];
  }
}
