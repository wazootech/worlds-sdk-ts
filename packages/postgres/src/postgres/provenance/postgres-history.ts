import type * as rdfjs from "@rdfjs/types";
import type {
  EraseRequest,
  HistoryHandler,
  HistoryRequest,
  HistoryResponse,
  HistoryStart,
} from "@wazootech/worlds-sdk/quad-store";
import {
  checkHistoryRequest,
  HistoryUnavailableError,
  replayHistory,
} from "@wazootech/worlds-sdk/quad-store";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { PostgresProvenanceStore } from "./postgres-provenance-store.ts";
import { readAllQuads, readRemoved } from "./kept-quads.ts";
import { lockWorld, type ProvenanceTables } from "./provenance-tables.ts";

/** PostgresHistoryOptions configures PostgresHistory. */
export interface PostgresHistoryOptions {
  sql: PostgresSql;
  tables: ProvenanceTables;

  /** erase takes facts out with their records and kept text (see createProvenanceErase). */
  erase: (quads: readonly rdfjs.Quad[]) => Promise<void>;
}

/**
 * PostgresHistory keeps a world's history in its provenance tables: the start
 * mark in the state row and the text of each fact removed since then. Past
 * states are replayed from the records with the SDK's `replayHistory`, as in
 * every store.
 */
export class PostgresHistory implements HistoryHandler {
  public constructor(private readonly options: PostgresHistoryOptions) {}

  /** startHistory turns history on from now; see HistoryHandler. */
  public async startHistory(): Promise<HistoryStart> {
    const { tables } = this.options;
    return await this.options.sql.begin(async (tx) => {
      const mark = await lockWorld(tx, tables);
      if (mark.started_at !== null) return { startedAt: mark.started_at };
      const startedAt = new Date().toISOString();
      await tx.unsafe(
        `UPDATE ${tables.state} SET started_at = $1, from_record =` +
          ` (SELECT COALESCE(MAX(record_id), 0) FROM ${tables.records})` +
          " WHERE id = 1",
        [startedAt],
      );
      return { startedAt };
    });
  }

  /** stopHistory turns history off; see HistoryHandler. */
  public async stopHistory(): Promise<void> {
    const { tables } = this.options;
    await this.options.sql.begin(async (tx) => {
      await lockWorld(tx, tables);
      await tx.unsafe(
        `UPDATE ${tables.state} SET started_at = NULL, from_record = NULL WHERE id = 1`,
      );
      await tx.unsafe(`DELETE FROM ${tables.removed}`);
    });
  }

  /** historyStart returns the start mark, or null while history is off. */
  public async historyStart(): Promise<HistoryStart | null> {
    const rows = await this.options.sql.unsafe<{ started_at: string | null }>(
      `SELECT started_at FROM ${this.options.tables.state} WHERE id = 1`,
    );
    const startedAt = rows[0]?.started_at;
    return startedAt ? { startedAt } : null;
  }

  /** stateAt reads one past state; see HistoryHandler. */
  public async stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    checkHistoryRequest(request);
    const { tables } = this.options;
    return await this.options.sql.begin(async (tx) => {
      const mark = await lockWorld(tx, tables);
      if (mark.started_at === null || mark.from_record === null) {
        throw new HistoryUnavailableError("History is off.");
      }
      const records = new PostgresProvenanceStore({
        sql: tx,
        tableName: tables.records,
      });
      const quads = replayHistory({
        stored: await readAllQuads(tx, tables.quads),
        records: await records.since(mark.from_record),
        removedQuads: await readRemoved(tx, tables.removed),
        start: { startedAt: mark.started_at },
        request,
      });
      return { quads };
    });
  }

  /** erase takes facts out for good; see HistoryHandler. */
  public async erase(request: EraseRequest): Promise<void> {
    await this.options.erase(request.quads);
  }
}
