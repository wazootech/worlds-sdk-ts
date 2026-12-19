/**
 * PostgresRdfjsStore — durable RDF/JS Store over PostgreSQL.
 *
 * The PostgreSQL quad primitive for the Worlds ecosystem, packaged with the
 * worlds impl per the agreed pattern (`SqliteStore` in `@wazootech/worlds-sqlite`,
 * `IndexeddbStore` in `@wazootech/worlds-indexeddb`, `LibsqlRdfjsStore` in
 * `@wazootech/worlds-libsql`).
 *
 * Layout (mirrors the sqlite/indexeddb shape 1:1):
 *
 * - `worlds_quads` keyed by the four position term-key columns
 *   `(skey, pkey, okey, gkey)` as the composite primary key, plus a JSONB
 *   `payload` holding the lossless term record (literal language/direction/
 *   datatype and RDF-star nesting round-trip exactly) — quads that differ
 *   only by graph never collide;
 * - secondary indexes on `pkey`, `okey`, `gkey`;
 * - `match()` filters on every bound position by term-key equality (exact,
 *   no residual JS filtering needed) with keyset pagination
 *   (`ORDER BY (skey, pkey, okey, gkey)` + row-value comparisons);
 * - every write is atomic: commit() and applyPatch() run inside one
 *   `sql.begin` transaction; a thrown callback rolls back.
 *
 * The engine remains store-agnostic and consumes this store through its
 * `createTransaction` hook:
 *
 *   const store = new PostgresRdfjsStore({ sql });
 *   const engine = new WazooSparqlEngine({
 *     store,
 *     createTransaction: () => store.createTransaction(),
 *   });
 *
 * The SQL surface is `PostgresSql` — a structural subset of postgres.js's
 * `Sql` (production) that the PGlite adapter (`createPGliteSql`) also
 * satisfies, so tests run fully in-memory.
 */
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import type {
  CommitResult,
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import { AsyncQuadStream } from "@wazootech/worlds-sdk/rdfjs";
import {
  createPostgresCommit,
  type PostgresCommitSearchOptions,
} from "@/postgres/commit/postgres-commit.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { quadKey } from "@/postgres/rdfjs-store/quad-key.ts";
import { idOf } from "@/postgres/provenance/record-commit.ts";
import { writeQuadRow } from "./write-quad-row.ts";
import { matchQuadPages, matchWhere } from "./match-quad-pages.ts";
import { ensurePostgresQuadsTable } from "@/postgres/rdfjs-store/postgres-quads-table.ts";
import {
  type PostgresTransaction,
  PostgresTransactionImpl,
} from "./postgres-transaction.ts";

export type { PostgresTransaction } from "./postgres-transaction.ts";
import {
  ensurePostgresProvenanceTables,
  provenanceTables,
} from "@/postgres/provenance/provenance-tables.ts";

/**
 * PostgresRdfjsStoreOptions configures PostgresRdfjsStore.
 */
export interface PostgresRdfjsStoreOptions {
  /** sql is the SQL surface (postgres.js Sql or the PGlite adapter). */
  sql: PostgresSql;

  /** Table name for quads (defaults to "worlds_quads"). */
  tableName?: string;

  /** match() page size for keyset pagination (default 1000). */
  matchPageSize?: number;

  /**
   * search turns on commit-time chunk projection into the search chunks table
   * (which must exist: see PostgresSearchIndex.ensureSchema). Unset, a commit
   * writes quads only and the store needs no chunks table.
   */
  search?: PostgresCommitSearchOptions;

  /**
   * provenance records every commit's provenance in the same transaction as
   * its quads; ensureSchema then creates the provenance tables too.
   */
  provenance?: boolean;
}

/**
 * PostgresRdfjsStore is a durable RDF/JS Store over PostgreSQL. It implements
 * the read side of rdfjs.Store plus addQuad/removeQuad, and offers
 * createTransaction() for atomic SPARQL updates and applyPatch() for atomic
 * bulk patches (the SDK's replace-import path).
 */
export class PostgresRdfjsStore implements rdfjs.Store<rdfjs.Quad> {
  private readonly sql: PostgresSql;
  private readonly tableName: string;
  private readonly matchPageSize: number;
  private readonly provenance: boolean;
  private readonly commit: ReturnType<typeof createPostgresCommit>;
  /** serialized write queue: every mutation runs after the previous one. */
  private mutationQueue: Promise<void> = Promise.resolve();
  /** the first failed addQuad or removeQuad since the last flush(). */
  private failedWrite?: { error: unknown };
  /** synchronous size approximation, refreshed after every write. */
  private liveCount = 0;

  public constructor(options: PostgresRdfjsStoreOptions) {
    this.sql = options.sql;
    this.tableName = options.tableName ?? "worlds_quads";
    this.matchPageSize = options.matchPageSize ?? 1000;
    this.provenance = options.provenance ?? false;
    this.commit = createPostgresCommit({
      sql: options.sql,
      quadsTableName: this.tableName,
      search: options.search,
      provenance: this.provenance,
    });
  }

  /**
   * ensureSchema creates the quads table and its secondary indexes, re-keys a
   * table written by an older version (see ensurePostgresQuadsTable), and
   * seeds the live count. Called by the SDK factory; safe to call again.
   */
  public async ensureSchema(): Promise<void> {
    await ensurePostgresQuadsTable(this.sql, this.tableName);
    if (this.provenance) {
      const tables = provenanceTables(this.tableName);
      await ensurePostgresProvenanceTables(this.sql, tables);
    }
    await this.refreshCount();
  }

  private async refreshCount(): Promise<void> {
    const rows = await this.sql.unsafe<{ count: string }>(
      `SELECT COUNT(*) AS count FROM ${this.tableName}`,
    );
    this.liveCount = Number(rows[0]?.count ?? 0);
  }

  /**
   * flush resolves once every queued write has run. It rejects with the first
   * addQuad or removeQuad that failed since the last flush.
   */
  public async flush(): Promise<void> {
    await this.mutationQueue;
    const failed = this.failedWrite;
    this.failedWrite = undefined;
    if (failed) throw failed.error;
  }

  /**
   * enqueueWrite serializes a write transaction behind all prior writes and
   * refreshes the live count on completion.
   */
  private enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(async () => {
      const result = await work();
      await this.refreshCount();
      return result;
    });
    this.mutationQueue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  /**
   * applyPatch persists a patch atomically, through the shared SQL commit core
   * (`commitSqlPatch`) in one SQL transaction: the replace-import wipe, the
   * deletions, the novel quads, and (when `search` is configured) their chunk
   * rows land together or not at all. Embedding runs before the transaction
   * opens, so an embedding failure throws with nothing written.
   * context.importMode === "replace" clears the table first (the SDK's
   * replace-import contract). With `provenance`, the records join that
   * transaction.
   */
  public async applyPatch(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<void> {
    await this.commitPatch(patch, context);
  }

  /** commitPatch is applyPatch, returning the commit's ID when provenance names one. */
  public commitPatch(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<CommitResult> {
    return this.enqueueWrite(async () => {
      // A patch may repeat a quad; one row (and one set of chunks) is enough.
      const unique = new Map(patch.insertions.map((q) => [quadKey(q), q]));
      const { commitId } = await this.commit(
        { deletions: patch.deletions, insertions: [...unique.values()] },
        context,
      );
      return commitId === undefined ? {} : { commitId };
    });
  }

  /** createTransaction returns a fresh transaction over this store. */
  public createTransaction(): PostgresTransaction {
    return new PostgresTransactionImpl(this);
  }

  public addQuad(quad: rdfjs.Quad): this;
  public addQuad(
    subject: rdfjs.Term,
    predicate: rdfjs.Term,
    object: rdfjs.Term,
    graph?: rdfjs.Term,
  ): this;
  public addQuad(
    quadOrSubject: rdfjs.Quad | rdfjs.Term,
    predicate?: rdfjs.Term,
    object?: rdfjs.Term,
    graph?: rdfjs.Term,
  ): this {
    const quad =
      predicate !== undefined && object !== undefined
        ? DataFactory.quad(
            // RDF 1.2 allows any term in any position (literal subjects in
            // quoted triples); the engine's position types are narrower, so cast.
            quadOrSubject as rdfjs.Quad_Subject,
            predicate as rdfjs.Quad_Predicate,
            object as rdfjs.Quad_Object,
            graph as rdfjs.Quad_Graph,
          )
        : (quadOrSubject as rdfjs.Quad);
    // SQL writes are asynchronous; the rdfjs.Store interface types addQuad
    // as synchronous, so the write is queued and the caller can await it
    // via flush() or a later read.
    this.writeOne(quad, false);
    return this;
  }

  /** removeQuad queues the quad's removal; see addQuad. */
  public removeQuad(quad: rdfjs.Quad): this {
    this.writeOne(quad, true);
    return this;
  }

  /**
   * writeOne queues a one-quad change as a commit, so search chunks and
   * provenance stay in step. A quad the q2 ID scheme cannot address gets
   * neither, so its row is written by its term keys alone. The caller gets no
   * promise, so a failure waits for flush() to report it.
   */
  private writeOne(quad: rdfjs.Quad, remove: boolean): void {
    const { sql, tableName } = this;
    const patch = remove
      ? { insertions: [], deletions: [quad] }
      : { insertions: [quad], deletions: [] };
    const written: Promise<unknown> =
      idOf(quad) === null
        ? this.enqueueWrite(() => writeQuadRow(sql, tableName, quad, remove))
        : this.commitPatch(patch);
    written.catch((error: unknown) => (this.failedWrite ??= { error }));
  }

  public remove(stream: rdfjs.Stream<rdfjs.Quad>): rdfjs.Stream<rdfjs.Quad> {
    stream.on("data", (q: rdfjs.Quad) => this.removeQuad(q));
    return stream;
  }

  public import(stream: rdfjs.Stream<rdfjs.Quad>): rdfjs.Stream<rdfjs.Quad> {
    stream.on("data", (q: rdfjs.Quad) => this.addQuad(q));
    return stream;
  }

  /**
   * matchPages reads the matching quads a page at a time (see
   * matchQuadPages); match() streams it.
   */
  public matchPages(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): AsyncGenerator<rdfjs.Quad> {
    const pattern = [subject, predicate, object, graph];
    return matchQuadPages(
      this.sql,
      this.tableName,
      this.matchPageSize,
      pattern,
    );
  }

  /**
   * match returns an async paged stream of the matching quads. Every bound
   * position filters by exact term-key equality, so no residual JS filter is
   * needed.
   */
  public match(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): AsyncQuadStream {
    return new AsyncQuadStream(() =>
      this.matchPages(subject, predicate, object, graph),
    );
  }

  /** getQuads collects the matching quads into an array. */
  public async getQuads(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): Promise<rdfjs.Quad[]> {
    const stream = this.match(subject, predicate, object, graph);
    const quads: rdfjs.Quad[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (q: rdfjs.Quad) => quads.push(q));
      stream.on("end", () => resolve());
      stream.on("error", reject);
    });
    return quads;
  }

  /** countQuads returns the number of quads matching the pattern. */
  public async countQuads(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): Promise<number> {
    const { where, args } = matchWhere([subject, predicate, object, graph]);
    const sqlText =
      `SELECT COUNT(*) AS count FROM ${this.tableName}` +
      (where.length > 0 ? ` WHERE ${where.join(" AND ")}` : "");
    const rows = await this.sql.unsafe<{ count: string }>(sqlText, args);
    return Number(rows[0]?.count ?? 0);
  }

  /**
   * removeMatches deletes every matching quad in one SQL transaction and
   * streams the removed quads.
   */
  public removeMatches(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): AsyncQuadStream {
    return new AsyncQuadStream(() =>
      this.removeMatchesGenerator(subject, predicate, object, graph),
    );
  }

  /**
   * removeMatchesGenerator is the async generator backing removeMatches:
   * it loads the matching quads, deletes them in one SQL transaction, then
   * yields each removed quad.
   */
  private async *removeMatchesGenerator(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): AsyncGenerator<rdfjs.Quad> {
    const matches = await this.getQuads(subject, predicate, object, graph);
    if (matches.length > 0) {
      await this.applyPatch({ insertions: [], deletions: matches });
      for (const quad of matches) {
        yield quad;
      }
    }
  }

  /** deleteGraph removes every quad in the named graph. */
  public deleteGraph(graph: rdfjs.Quad_Graph | string): AsyncQuadStream {
    const graphTerm =
      typeof graph === "string" ? DataFactory.namedNode(graph) : graph;
    return this.removeMatches(null, null, null, graphTerm);
  }

  /**
   * size is the synchronous count approximation — refreshed after every
   * write transaction and on ensureSchema. PostgreSQL has no synchronous
   * count; consumers needing the exact count await countQuads() instead.
   */
  public get size(): number {
    return this.liveCount;
  }

  /** close releases the underlying SQL connections. */
  public async close(): Promise<void> {
    await this.sql.end();
  }
}
