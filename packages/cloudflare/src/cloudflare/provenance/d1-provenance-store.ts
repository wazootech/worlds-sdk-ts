import type {
  ProvenanceHistory,
  ProvenanceListQuery,
  ProvenanceRecord,
  ProvenanceRecordInput,
  ProvenanceRecordType,
  ProvenanceStore,
} from "@wazootech/worlds-sdk/quad-store";
import { InMemoryProvenanceStore } from "@wazootech/worlds-sdk/quad-store";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildInsertProvenance,
  buildSelectProvenance,
  buildSelectProvenanceChains,
  buildSelectQuadRecords,
} from "./d1-provenance-sql.ts";

/** D1ProvenanceStoreOptions scopes a D1ProvenanceStore. */
export interface D1ProvenanceStoreOptions {
  /** connection is the D1ConnectionDriver wrapping the D1 binding. */
  connection: D1ConnectionDriver;

  /** worldId scopes every read and write to one logical world. */
  worldId?: string;
}

/** recordFromRow maps a `provenance` row to the SDK's record, omitting empty fields. */
function recordFromRow(row: Record<string, unknown>): ProvenanceRecord {
  return {
    quadId: String(row.quad_id),
    recordedAt: String(row.recorded_at),
    type: row.type as ProvenanceRecordType,
    ...(row.writer != null && { writer: String(row.writer) }),
    ...(row.source != null && { source: String(row.source) }),
    ...(row.supersedes_quad_id != null && {
      supersedesQuadId: String(row.supersedes_quad_id),
    }),
    ...(row.commit_id != null && { commitId: String(row.commit_id) }),
  };
}

/**
 * D1ProvenanceStore is the durable ProvenanceStore over the `provenance` table.
 * Commits do not go through `record`: they write their records in the same batch
 * as the quads (see `planD1Provenance`).
 */
export class D1ProvenanceStore implements ProvenanceStore {
  public constructor(private readonly options: D1ProvenanceStoreOptions) {}

  /** record appends one record on its own, outside any commit. */
  public async record(input: ProvenanceRecordInput): Promise<ProvenanceRecord> {
    const recordedAt = input.recordedAt ?? new Date().toISOString();
    const type = input.type ?? "write";
    await this.options.connection.batch(
      buildInsertProvenance(
        type,
        [[input.quadId, input.supersedesQuadId]],
        {
          recordedAt,
          writer: input.writer,
          source: input.source,
          commitId: input.commitId,
        },
        this.options.worldId,
      ),
    );
    return { ...input, recordedAt, type };
  }

  /** list returns matching records, oldest first. */
  public async list(query?: ProvenanceListQuery): Promise<ProvenanceRecord[]> {
    const { rows } = await this.options.connection.execute(
      buildSelectProvenance(query ?? {}, this.options.worldId),
    );
    return rows.map(recordFromRow);
  }

  /** history walks what the quad replaced and what replaced it. */
  public async history(quadId: string): Promise<ProvenanceHistory> {
    return await (await this.load([quadId])).history(quadId);
  }

  /**
   * load reads the records of `quadIds` in one query, with their full correction
   * chains unless `chains` is false, into the SDK's in-memory store, so walks
   * behave exactly as they do there.
   */
  public async load(
    quadIds: readonly string[],
    chains = true,
  ): Promise<InMemoryProvenanceStore> {
    const build = chains ? buildSelectProvenanceChains : buildSelectQuadRecords;
    const { rows } = await this.options.connection.execute(
      build(quadIds, this.options.worldId),
    );
    const loaded = new InMemoryProvenanceStore();
    for (const row of rows) await loaded.record(recordFromRow(row));
    return loaded;
  }
}
