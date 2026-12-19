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
  hashQuad,
  HistoryUnavailableError,
  replayHistory,
} from "@wazootech/worlds-sdk/quad-store";
import type { SqlStatement } from "@/sql-core/sql-statement.ts";
import {
  buildEraseRecords,
  buildSelectHistoryRecords,
  buildSelectHistoryStart,
  buildStartHistory,
  buildStopHistory,
} from "./history-sql.ts";
import { recordFromRow, type SqlConnection } from "./sql-provenance-store.ts";

/** SqlHistoryOptions are what SqlHistory reads and writes through. */
export interface SqlHistoryOptions {
  /** connection runs the history statements. */
  connection: SqlConnection;

  /** storedQuads reads every quad the world stores now. */
  storedQuads: () => Promise<rdfjs.Quad[]>;

  /** selectRemoved reads the `history_removed` rows, as `quadFromRow` takes them. */
  selectRemoved: SqlStatement;

  /** quadFromRow reads back the text of a removed fact. */
  quadFromRow: (row: Record<string, unknown>) => rdfjs.Quad;

  /** removeQuads takes quads out of the store, running `statements` in the same batch. */
  removeQuads: (
    quads: readonly rdfjs.Quad[],
    statements: SqlStatement[],
  ) => Promise<void>;
}

/** HistoryMark is the start mark as stored. */
interface HistoryMark extends HistoryStart {
  fromRecord: number;
}

/**
 * SqlHistory keeps a world's history in SQL: the start mark, and the text of
 * each fact removed since then, which commits keep in their own batch (see
 * buildKeepRemovedQuads). A past state is the stored facts with the newer
 * records undone, as the SDK's replayHistory works it out.
 */
export class SqlHistory implements HistoryHandler {
  public constructor(private readonly options: SqlHistoryOptions) {}

  /** startHistory turns history on from now; see HistoryHandler. */
  public async startHistory(): Promise<HistoryStart> {
    const { connection } = this.options;
    await connection.execute(buildStartHistory(new Date().toISOString()));
    const mark = await this.mark();
    return { startedAt: mark!.startedAt };
  }

  /** stopHistory turns history off; see HistoryHandler. */
  public async stopHistory(): Promise<void> {
    await this.options.connection.batch(buildStopHistory());
  }

  /** historyStart returns the start mark, or null while history is off. */
  public async historyStart(): Promise<HistoryStart | null> {
    const mark = await this.mark();
    return mark && { startedAt: mark.startedAt };
  }

  /**
   * stateAt reads one past state; see HistoryHandler. The stored facts are
   * read in pages, so other commits can land meanwhile: the records are read
   * before and after the facts, and the ones added in between are always
   * undone. An erase or a stopHistory during the read is not covered.
   */
  public async stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    checkHistoryRequest(request);
    const mark = await this.mark();
    if (!mark) throw new HistoryUnavailableError("History is off.");
    const { connection, selectRemoved, quadFromRow } = this.options;
    const before = await connection.execute(
      buildSelectHistoryRecords(mark.fromRecord),
    );
    const stored = await this.options.storedQuads();
    const last = Number(before.rows.at(-1)?.record_id ?? mark.fromRecord);
    const during = await connection.execute(buildSelectHistoryRecords(last));
    const records = [...before.rows, ...during.rows];
    const removed = await connection.execute(selectRemoved);
    const quads = replayHistory({
      stored,
      records: records.map(recordFromRow),
      settled: before.rows.length,
      removedQuads: new Map(
        removed.rows.map((row) => [String(row.quad_id), quadFromRow(row)]),
      ),
      start: { startedAt: mark.startedAt },
      request,
    });
    return { quads };
  }

  /** erase takes facts out for good, with their records and kept text; see HistoryHandler. */
  public async erase(request: EraseRequest): Promise<void> {
    const ids = request.quads.flatMap((quad) => idOf(quad) ?? []);
    await this.options.removeQuads(request.quads, buildEraseRecords(ids));
  }

  /** mark reads the start mark, or null while history is off. */
  private async mark(): Promise<HistoryMark | null> {
    const { rows } = await this.options.connection.execute(
      buildSelectHistoryStart(),
    );
    const row = rows[0];
    if (!row) return null;
    return {
      startedAt: String(row.started_at),
      fromRecord: Number(row.from_record),
    };
  }
}

/** idOf is a quad's ID, or null for one the ID scheme cannot address, which has no records. */
function idOf(quad: rdfjs.Quad): string | null {
  try {
    return hashQuad(quad);
  } catch {
    return null;
  }
}
