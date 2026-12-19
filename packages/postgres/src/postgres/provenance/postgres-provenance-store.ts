import type {
  ProvenanceHistory,
  ProvenanceListQuery,
  ProvenanceRecord,
  ProvenanceRecordInput,
  ProvenanceRecordType,
  ProvenanceStore,
} from "@wazootech/worlds-sdk/quad-store";
import { InMemoryProvenanceStore } from "@wazootech/worlds-sdk/quad-store";
import type { Tx } from "./provenance-tables.ts";

/** PostgresProvenanceStoreOptions configures PostgresProvenanceStore. */
export interface PostgresProvenanceStoreOptions {
  /** sql is the SQL surface, or an open transaction's. */
  sql: Tx;

  /** tableName is the records table (default "worlds_quads_provenance"). */
  tableName?: string;
}

/** ProvenanceRow is one row of the records table. */
interface ProvenanceRow {
  quad_id: string;
  type: string;
  recorded_at: string;
  writer: string | null;
  source: string | null;
  supersedes_quad_id: string | null;
  commit_id: string | null;
}

/** recordFromRow maps a row to the SDK's record, leaving empty fields out. */
function recordFromRow(row: ProvenanceRow): ProvenanceRecord {
  return {
    quadId: row.quad_id,
    recordedAt: row.recorded_at,
    type: row.type as ProvenanceRecordType,
    ...(row.writer != null && { writer: row.writer }),
    ...(row.source != null && { source: row.source }),
    ...(row.supersedes_quad_id != null && {
      supersedesQuadId: row.supersedes_quad_id,
    }),
    ...(row.commit_id != null && { commitId: row.commit_id }),
  };
}

/**
 * PostgresProvenanceStore is the durable ProvenanceStore over a world's
 * records table. Commits write their records in their own transaction (see
 * recordCommit); `record` appends one on its own.
 */
export class PostgresProvenanceStore implements ProvenanceStore {
  private readonly table: string;

  public constructor(private readonly options: PostgresProvenanceStoreOptions) {
    this.table = options.tableName ?? "worlds_quads_provenance";
  }

  /** record appends one record; recordedAt defaults to now. */
  public async record(input: ProvenanceRecordInput): Promise<ProvenanceRecord> {
    const record: ProvenanceRecord = {
      ...input,
      recordedAt: input.recordedAt ?? new Date().toISOString(),
      type: input.type ?? "write",
    };
    await this.append([record]);
    return record;
  }

  /** append writes records in one statement, in order. */
  public async append(records: readonly ProvenanceRecord[]): Promise<void> {
    if (records.length === 0) return;
    const rows = records.map((record) => [
      record.quadId,
      record.type ?? "write",
      record.recordedAt,
      record.writer ?? null,
      record.source ?? null,
      record.supersedesQuadId ?? null,
      record.commitId ?? null,
    ]);
    const fields = rows[0]!.map((_, i) => `e->>${i}`).join(", ");
    await this.options.sql.unsafe(
      `INSERT INTO ${this.table} (quad_id, type, recorded_at, writer, source,` +
        ` supersedes_quad_id, commit_id) SELECT ${fields}` +
        " FROM json_array_elements($1::text::json) WITH ORDINALITY AS t(e, n) ORDER BY n",
      [JSON.stringify(rows)],
    );
  }

  /** list returns matching records, oldest first. */
  public async list(query?: ProvenanceListQuery): Promise<ProvenanceRecord[]> {
    return await this.select(query?.quadId, query?.type);
  }

  /** since returns the records after `recordId`, oldest first. */
  public async since(recordId: string | number): Promise<ProvenanceRecord[]> {
    return await this.select(undefined, undefined, recordId);
  }

  /** history walks what the quad replaced and what replaced it. */
  public async history(quadId: string): Promise<ProvenanceHistory> {
    // Load the records of both chains, then walk them the way the SDK does.
    const { table } = this;
    const rows = await this.options.sql.unsafe<ProvenanceRow>(
      `WITH RECURSIVE up(id) AS (SELECT $1::text UNION SELECT p.supersedes_quad_id` +
        ` FROM ${table} p JOIN up ON p.quad_id = up.id` +
        " WHERE p.supersedes_quad_id IS NOT NULL)," +
        ` down(id) AS (SELECT $1::text UNION SELECT p.quad_id FROM ${table} p` +
        " JOIN down ON p.supersedes_quad_id = down.id)" +
        ` SELECT * FROM ${table} WHERE quad_id IN (SELECT id FROM up)` +
        " OR supersedes_quad_id IN (SELECT id FROM down) ORDER BY record_id",
      [quadId],
    );
    const loaded = new InMemoryProvenanceStore();
    for (const row of rows) await loaded.record(recordFromRow(row));
    return await loaded.history(quadId);
  }

  /** erase deletes the records of `quadIds` and the links other records have to them. */
  public async erase(quadIds: readonly string[]): Promise<void> {
    const ids = [...quadIds];
    await this.options.sql.unsafe(
      `DELETE FROM ${this.table} WHERE quad_id = ANY($1::text[])`,
      [ids],
    );
    await this.options.sql.unsafe(
      `UPDATE ${this.table} SET supersedes_quad_id = NULL` +
        " WHERE supersedes_quad_id = ANY($1::text[])",
      [ids],
    );
  }

  /** select reads records narrowed by quad, type and first record, oldest first. */
  private async select(
    quadId?: string,
    type?: ProvenanceRecordType,
    after?: string | number,
  ): Promise<ProvenanceRecord[]> {
    const filters = Object.entries({ quad_id: quadId, type, record_id: after })
      .filter(([, value]) => value !== undefined)
      .map(([column, value]) => [column, value] as const);
    const where = filters
      .map(
        ([column], i) =>
          `${column} ${column === "record_id" ? ">" : "="} $${i + 1}`,
      )
      .join(" AND ");
    const rows = await this.options.sql.unsafe<ProvenanceRow>(
      `SELECT * FROM ${this.table}${where && ` WHERE ${where}`} ORDER BY record_id`,
      filters.map(([, value]) => value),
    );
    return rows.map(recordFromRow);
  }
}
