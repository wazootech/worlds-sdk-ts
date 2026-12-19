import { type Client, createClient } from "@libsql/client";
import { collectQuadsFromStream } from "@wazootech/worlds-sdk/quad-store";
import type { HistoryConformanceSubject } from "@wazootech/worlds-sdk/testing";
import { SqlProvenanceStore } from "@wazootech/worlds-sqlite/sql-core";
import { initializeLibsqlSchema } from "@/libsql/initialize-libsql-schema.ts";
import { LibsqlConnectionDriver } from "@/libsql/libsql-connection-driver.ts";
import {
  testLibsqlSchemaBuilder,
  testLibsqlSearchQueryBuilder,
} from "@/libsql/libsql-test-fixtures.ts";
import { LibsqlQuadStore } from "@/libsql/quad-store/mod.ts";
import { LibsqlRdfjsStore } from "@/libsql/rdfjs-store/mod.ts";
import { createLibsqlProvenance } from "./libsql-provenance.ts";

/** Hold is a batch a test holds back: `reached` settles when it arrives, and `release` lets it run. */
export interface Hold {
  reached: Promise<void>;
  release: () => void;
}

/** TestConnection fails or holds back batches when a test asks it to. */
export class TestConnection extends LibsqlConnectionDriver {
  /** failWhen, set, fails the first batch it accepts. */
  public failWhen: ((sql: string[]) => boolean) | undefined;

  private hold: (() => Promise<void>) | undefined;

  /** holdNext holds back the next batch until the test releases it. */
  public holdNext(): Hold {
    let reached!: () => void;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    this.hold = () => {
      reached();
      return released;
    };
    return { reached: arrived, release };
  }

  public override async batch(
    statements: Parameters<LibsqlConnectionDriver["batch"]>[0],
  ): Promise<void> {
    const hold = this.hold;
    this.hold = undefined;
    if (hold) await hold();
    const sql = statements.map((s) => (typeof s === "string" ? s : s.sql));
    if (this.failWhen?.(sql)) {
      this.failWhen = undefined;
      throw new Error("write failed on purpose");
    }
    return await super.batch(statements);
  }
}

/** TestSubject is a conformance subject and the connection under it. */
export interface TestSubject extends HistoryConformanceSubject {
  connection: TestConnection;
}

/** TestSubjectOptions are a test subject's database and its quad store's write limits. */
export interface TestSubjectOptions {
  /** client is the database to open (default: an empty one in memory). */
  client?: Client;
  maxAtomicStatements?: number;
  maxWriteBatchSize?: number;
}

/** openSubject opens a database with provenance on. */
export async function openSubject(
  options: TestSubjectOptions = {},
): Promise<TestSubject> {
  const connection = new TestConnection(
    options.client ?? createClient({ url: ":memory:" }),
  );
  await initializeLibsqlSchema(connection, testLibsqlSchemaBuilder, true);
  const store = new LibsqlRdfjsStore({ connection });
  const searchQueryBuilder = testLibsqlSearchQueryBuilder;
  const quadStore = new LibsqlQuadStore({
    maxAtomicStatements: options.maxAtomicStatements,
    maxWriteBatchSize: options.maxWriteBatchSize,
    connection,
    store,
    searchQueryBuilder,
    provenance: { enabled: true },
  });
  const { history } = createLibsqlProvenance({
    connection,
    store,
    searchQueryBuilder,
  });
  const records = new SqlProvenanceStore({ connection });
  return {
    connection,
    commit: (patch, context) =>
      quadStore
        .createTransaction()
        .removeQuads(patch.deletions)
        .addQuads(patch.insertions)
        .commit(context),
    storedQuads: () => collectQuadsFromStream(store.match()),
    records: () => records.list(),
    failNextWrite: () => {
      connection.failWhen = () => true;
    },
    startHistory: () => history.startHistory(),
    stopHistory: () => history.stopHistory(),
    stateAt: (request) => history.stateAt(request),
    erase: (quads) => history.erase({ quads }),
  };
}
