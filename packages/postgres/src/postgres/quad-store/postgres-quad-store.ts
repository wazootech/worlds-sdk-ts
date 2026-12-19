import type {
  CommitResult,
  EraseRequest,
  ExportRequest,
  ExportResponse,
  HistoryHandler,
  HistoryRequest,
  HistoryResponse,
  HistoryStart,
  ImportRequest,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  QuadStoreInterface,
} from "@wazootech/worlds-sdk/quad-store";
import {
  exportQuadsResponse,
  materializeImportQuads,
} from "@wazootech/worlds-sdk/quad-store";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import {
  createPostgresCommitParts,
  type PostgresCommitSearchOptions,
} from "@/postgres/commit/postgres-commit.ts";
import { PostgresHistory } from "@/postgres/provenance/postgres-history.ts";
import { PostgresProvenanceStore } from "@/postgres/provenance/postgres-provenance-store.ts";
import { createProvenanceErase } from "@/postgres/provenance/provenance-commit.ts";
import { provenanceTables } from "@/postgres/provenance/provenance-tables.ts";
import { queryProvenance } from "@/postgres/provenance/query-provenance.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/** PostgresProvenanceOptions turns on durable provenance and history for one world. */
export interface PostgresProvenanceOptions {
  /** enabled opts the world in. `{ enabled: false }` is the same as omitting it. */
  enabled: boolean;
}

/**
 * PostgresQuadStoreOptions defines the configuration options for PostgresQuadStore.
 */
export interface PostgresQuadStoreOptions {
  sql: PostgresSql;
  tableName?: string;

  /** search turns on commit-time chunk projection (see PostgresRdfjsStoreOptions). */
  search?: PostgresCommitSearchOptions;

  /**
   * provenance records each commit in the provenance tables, in the commit's
   * transaction, and turns on provenance queries and history. Off by default.
   */
  provenance?: PostgresProvenanceOptions;
}

/**
 * PostgresQuadStore is a PostgreSQL-backed quad store satisfying the
 * QuadStoreInterface contract. Imports parse serialized sources with the
 * SDK's shared parser and persist through the store's applyPatch (one SQL
 * transaction per import, replace-mode clearing); exports reconstruct quads
 * losslessly from the JSONB payload. With provenance on, it also answers
 * provenance queries and keeps history.
 */
export class PostgresQuadStore implements QuadStoreInterface, HistoryHandler {
  private readonly store: PostgresRdfjsStore;
  private readonly history?: PostgresHistory;
  private schema?: Promise<void>;

  /** provenanceStore reads the world's records; absent with provenance off. */
  public readonly provenanceStore?: PostgresProvenanceStore;

  constructor(options: PostgresQuadStoreOptions) {
    const tableName = options.tableName ?? "worlds_quads";
    const provenance = options.provenance?.enabled ?? false;
    this.store = new PostgresRdfjsStore({ ...options, provenance });
    if (!provenance) return;
    const tables = provenanceTables(tableName);
    const { sql } = options;
    this.provenanceStore = new PostgresProvenanceStore({
      sql,
      tableName: tables.records,
    });
    const parts = createPostgresCommitParts({
      sql,
      quadsTableName: tableName,
      search: options.search,
    });
    const erase = createProvenanceErase({ ...parts, sql, tables });
    this.history = new PostgresHistory({ sql, tables, erase });
  }

  /**
   * Imports quad data into PostgreSQL and returns the commit's ID. Serialized
   * sources (N-Quads, Turtle, TriG) are parsed with the SDK's shared parser.
   */
  async import(request: ImportRequest): Promise<CommitResult> {
    await this.ready();
    const quads = await materializeImportQuads(request.source);
    return await this.store.commitPatch(
      { insertions: quads, deletions: [] },
      { importMode: request.mode ?? "merge", provenance: request.provenance },
    );
  }

  /** Exports quad data from PostgreSQL, losslessly. */
  async export(request: ExportRequest): Promise<ExportResponse> {
    const quads = await this.store.getQuads();
    return await exportQuadsResponse(quads, request);
  }

  /** provenanceQuery returns the records and history of the matching quads. */
  async provenanceQuery(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    if (!this.provenanceStore) {
      throw new Error("Provenance is not configured.");
    }
    await this.ready();
    return await queryProvenance(this.store, this.provenanceStore, request);
  }

  /** startHistory turns history on from now; see HistoryHandler. */
  async startHistory(): Promise<HistoryStart> {
    return await (await this.withHistory()).startHistory();
  }

  /** stopHistory turns history off; see HistoryHandler. */
  async stopHistory(): Promise<void> {
    await (await this.withHistory()).stopHistory();
  }

  /** historyStart returns the start mark, or null while history is off. */
  async historyStart(): Promise<HistoryStart | null> {
    return await (await this.withHistory()).historyStart();
  }

  /** stateAt reads one past state; see HistoryHandler. */
  async stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    return await (await this.withHistory()).stateAt(request);
  }

  /** erase takes facts out for good; see HistoryHandler. */
  async erase(request: EraseRequest): Promise<void> {
    await (await this.withHistory()).erase(request);
  }

  /**
   * withHistory returns the history once the tables exist, or throws when
   * provenance is off.
   */
  private async withHistory(): Promise<PostgresHistory> {
    if (!this.history) {
      throw new Error("History is not configured: turn on provenance.");
    }
    await this.ready();
    return this.history;
  }

  /** ready creates the tables on first use; a failed attempt is tried again. */
  private async ready(): Promise<void> {
    this.schema ??= this.store.ensureSchema().catch((error: unknown) => {
      this.schema = undefined;
      throw error;
    });
    await this.schema;
  }
}
