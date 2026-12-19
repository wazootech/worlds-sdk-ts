import type { HistoryConformanceSubject } from "@wazootech/worlds-sdk/testing";
import { PostgresQuadStore } from "@/postgres/quad-store/postgres-quad-store.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { FailOnceSql } from "./postgres-commit-subject.ts";

/** ProvenanceWorld is one world with provenance on, in a shared database. */
export interface ProvenanceWorld {
  sql: FailOnceSql;
  tableName: string;
  store: PostgresRdfjsStore;
  quadStore: PostgresQuadStore;
  subject: HistoryConformanceSubject;
}

/**
 * ProvenanceDatabase hands out fresh worlds, each in its own tables of one
 * PGlite database, so a suite does not start a database per case.
 */
export class ProvenanceDatabase {
  private worlds = 0;

  private constructor(public readonly sql: FailOnceSql) {}

  /** open starts a PGlite database, or uses the server `sql` is connected to. */
  public static async open(sql?: PostgresSql): Promise<ProvenanceDatabase> {
    const inner = sql ?? (await createPGliteSql());
    return new ProvenanceDatabase(new FailOnceSql(inner));
  }

  /** world opens a world with provenance on: a fresh, empty one unless `tableName` names it. */
  public async world(
    sql: PostgresSql = this.sql,
    tableName = `world${++this.worlds}_quads`,
  ): Promise<ProvenanceWorld> {
    const store = new PostgresRdfjsStore({ sql, tableName, provenance: true });
    await store.ensureSchema();
    const quadStore = new PostgresQuadStore({
      sql,
      tableName,
      provenance: { enabled: true },
    });
    const subject: HistoryConformanceSubject = {
      commit: (patch, context) => store.applyPatch(patch, context),
      storedQuads: () => store.getQuads(),
      records: () => quadStore.provenanceStore!.list(),
      failNextWrite: () => this.sql.failNextTransaction(),
      startHistory: () => quadStore.startHistory(),
      stopHistory: () => quadStore.stopHistory(),
      stateAt: (request) => quadStore.stateAt(request),
      erase: (quads) => quadStore.erase({ quads }),
    };
    return { sql: this.sql, tableName, store, quadStore, subject };
  }

  /** close stops the database. */
  public async close(): Promise<void> {
    await this.sql.end();
  }
}
