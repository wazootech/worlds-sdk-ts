/**
 * SqliteStore — durable, zero-extra-dependency RDF/JS Store over SQLite.
 *
 * The SQLite quad primitive for the Worlds ecosystem, packaged with the
 * worlds impl per the agreed pattern (the RDF/JS store lives inside the
 * worlds backend: `LibsqlRdfjsStore` in `@wazootech/worlds-libsql`, `PostgresRdfjsStore`
 * in `@wazootech/worlds-postgres`, `SqliteStore` here). Extracted from
 * `@wazootech/sparql-engine/sqlite` (v0.3.x) and re-based on the shared Worlds
 * stack: the engine's zero-dependency `DataFactory` (the same one
 * `@wazootech/worlds-sdk` uses) and the term identity in
 * `src/sqlite/term/term-key.ts` (parity-tested against the engine).
 *
 * The engine remains store-agnostic and consumes this store through its
 * `createTransaction` hook:
 *
 *   const store = new SqliteStore({ path: "data.sqlite" });
 *   const engine = new WazooSparqlEngine({
 *     store,
 *     createTransaction: () => store.createTransaction(),
 *   });
 *
 * Design notes
 * ------------
 * - Runs over a synchronous SQLite handle: `node:sqlite` DatabaseSync (Deno
 *   >= 2.1 / Node >= 22.5, the default) or `bun:sqlite` Database passed via
 *   `db` / a `createHandle` factory — both are builtins, not dependencies,
 *   and both structurally satisfy AnySyncSqliteHandle. Server-side
 *   deployments only; browser bundles should keep using an in-memory store.
 * - node:sqlite is resolved lazily (never at module load), so this module
 *   stays loadable on runtimes without it (Bun). On such runtimes, path-only
 *   construction throws and callers must pass `db` or `createHandle`.
 * - `PRAGMA busy_timeout` lets concurrent writers wait for the write lock
 *   instead of failing with SQLITE_BUSY when a transaction is in flight.
 * - Rows are keyed by a sound RDF-term equality key per position (`termKey`),
 *   with a composite primary key over all four positions so quads that
 *   differ only by graph never collide.
 * - `match` reconstructs quads from a lossless JSON payload (see
 *   `quad-payload.ts`); literal language, direction and datatype are
 *   preserved exactly (RDF-star triple terms included).
 * - Transactions run `BEGIN IMMEDIATE` ... `COMMIT` so a failed commit
 *   (`ROLLBACK`) leaves the dataset untouched, and WAL journaling keeps the
 *   database consistent across process crashes.
 */
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import type {
  AnySyncSqliteHandle,
  SyncSqliteHandleFactory,
} from "@/sqlite/any-sync-sqlite-handle.ts";
import { rollbackAfter } from "@/sqlite/rollback-after.ts";
import { termKey } from "@/sqlite/term/term-key.ts";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import { MemoryStream } from "@/sqlite/rdfjs-store/memory-stream.ts";
import {
  quadFromPayloadJson,
  quadToPayloadJson,
} from "@/sqlite/rdfjs-store/quad-payload.ts";
import {
  buildCountQuadsQuery,
  buildMatchQuadsQuery,
  buildSqliteQuadPatternWhereClause,
  DEFAULT_SQLITE_MATCH_PAGE_SIZE,
  type QuadKey,
  quadKeyFor,
  quadKeyString,
  type SqliteQuadPattern,
} from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";

/**
 * SqliteTransaction is the atomic patch contract a SPARQL update uses to
 * buffer writes. It is structurally identical to the engine's
 * `WazooSparqlTransaction` (and the worlds client's Transaction), so a store
 * producing it satisfies the engine's `createTransaction` hook with no
 * cross-package import.
 */
export interface SqliteTransaction {
  /** add buffers a single quad for insertion on the next commit. */
  add(quad: rdfjs.Quad): unknown;

  /** delete buffers a single quad for deletion on the next commit. */
  delete(quad: rdfjs.Quad): unknown;

  /** commit persists the buffered patch. */
  commit(): Promise<void>;

  /** rollback discards any uncommitted insertions and deletions. */
  rollback(): void;
}

/** quadsFromRows parses stored payloads one at a time, as they are pulled. */
function* quadsFromRows(
  rows: ReadonlyArray<{ payload: string }>,
): IterableIterator<rdfjs.Quad> {
  for (const row of rows) yield quadFromPayloadJson(row.payload);
}

/** SqliteStoreOptions configures SqliteStore. */
export interface SqliteStoreOptions {
  /** Path to the SQLite database file, or ":memory:" for a temp database. */
  path: string;

  /**
   * Pre-created synchronous SQLite handle to share instead of opening a new
   * one: a node:sqlite DatabaseSync, a bun:sqlite Database, or any other
   * AnySyncSqliteHandle. Used by createSqliteWorldsSdk so the L2 quad store,
   * search layer, and RDF/JS read path share a single handle (required for
   * ":memory:" and for a handle opened with allowExtension so sqlite-vec can
   * load). When provided, `path` is ignored.
   */
  db?: AnySyncSqliteHandle;

  /**
   * createHandle supplies the default handle when `db` is absent — the
   * injectable construction seam. Defaults to opening a node:sqlite
   * DatabaseSync for `path`; Bun callers can pass a factory over
   * bun:sqlite's Database instead. When provided, `path` is used as its
   * argument.
   */
  createHandle?: SyncSqliteHandleFactory;

  /** matchPageSize limits rows per quad read (default 1000). */
  matchPageSize?: number;

  /**
   * Test seam invoked inside commit(), after BEGIN IMMEDIATE and before any
   * row is written. Throw to exercise the atomic-rollback path.
   */
  beforeCommit?: (db: AnySyncSqliteHandle) => void;
}

/**
 * SqliteTransactionImpl buffers a SPARQL update patch and applies it
 * atomically on commit. The last operation on a quad wins, whether or not the
 * quad is stored.
 */
class SqliteTransactionImpl implements SqliteTransaction {
  /** quadKeyString -> quad, for insert; a Map keeps the last insert of a key. */
  private readonly inserted = new Map<string, rdfjs.Quad>();
  /** quadKeyString -> key, for deletion (net of any insert of the same key). */
  private readonly deleted = new Map<string, QuadKey>();

  public constructor(private readonly store: SqliteStore) {}

  public add(quad: rdfjs.Quad): void {
    const id = quadKeyString(quadKeyFor(quad));
    this.deleted.delete(id);
    this.inserted.set(id, quad);
  }

  public delete(quad: rdfjs.Quad): void {
    // The quad may also be stored, so dropping a buffered insert is not enough.
    const key = quadKeyFor(quad);
    this.inserted.delete(quadKeyString(key));
    this.deleted.set(quadKeyString(key), key);
  }

  public commit(): Promise<void> {
    // node:sqlite is synchronous, so commit resolves once the COMMIT lands.
    const db = this.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      this.store.options.beforeCommit?.(db);
      for (const key of this.deleted.values()) {
        this.store.removeQuadByKey(key);
      }
      for (const quad of this.inserted.values()) {
        this.store.insertQuad(quad);
      }
      db.exec("COMMIT");
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(rollbackAfter(db, error));
    }
  }

  public rollback(): void {
    this.inserted.clear();
    this.deleted.clear();
  }
}

/**
 * SqliteStore is a durable RDF/JS Store. It implements the read side of
 * rdfjs.Store plus addQuad/removeQuad, and offers createTransaction() for
 * atomic, restart-safe SPARQL updates.
 */
export class SqliteStore implements rdfjs.Store<rdfjs.Quad> {
  public readonly db: AnySyncSqliteHandle;

  public constructor(public readonly options: SqliteStoreOptions) {
    this.db =
      options.db ??
      options.createHandle?.(options.path) ??
      createNodeSqliteHandle(options.path);
    // busy_timeout goes first: switching to WAL takes an exclusive lock, and
    // without a timeout already set, a second process opening the same new
    // database fails at once with "database is locked" instead of waiting.
    this.db.exec(
      "PRAGMA busy_timeout = 5000;" +
        "PRAGMA journal_mode = WAL;" +
        "CREATE TABLE IF NOT EXISTS quads (" +
        "  skey TEXT NOT NULL," +
        "  pkey TEXT NOT NULL," +
        "  okey TEXT NOT NULL," +
        "  gkey TEXT NOT NULL," +
        "  payload TEXT NOT NULL," +
        "  PRIMARY KEY (skey, pkey, okey, gkey)" +
        ") STRICT;" +
        "CREATE INDEX IF NOT EXISTS idx_quads_pkey ON quads (pkey);" +
        "CREATE INDEX IF NOT EXISTS idx_quads_okey ON quads (okey);" +
        "CREATE INDEX IF NOT EXISTS idx_quads_gkey ON quads (gkey);",
    );
  }

  /** createTransaction returns a fresh transaction over this store. */
  public createTransaction(): SqliteTransaction {
    return new SqliteTransactionImpl(this);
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
    this.insertQuad(quad);
    return this;
  }

  public removeQuad(quad: rdfjs.Quad): this {
    this.removeQuadByKey(quadKeyFor(quad));
    return this;
  }

  public remove(stream: rdfjs.Stream<rdfjs.Quad>): rdfjs.Stream<rdfjs.Quad> {
    stream.on("data", (q: rdfjs.Quad) => this.removeQuad(q));
    return stream;
  }

  public import(stream: rdfjs.Stream<rdfjs.Quad>): rdfjs.Stream<rdfjs.Quad> {
    stream.on("data", (q: rdfjs.Quad) => this.addQuad(q));
    return stream;
  }

  // NOTE: in match(), getQuads(), countQuads(), and removeMatches(),
  // initialize args as null by default early so we know their value early on
  // (which can save us some headache during debugging) and
  // type check any potential undefined values before processing further

  public match(
    subject: rdfjs.Term | null = null,
    predicate: rdfjs.Term | null = null,
    object: rdfjs.Term | null = null,
    graph: rdfjs.Term | null = null,
  ): MemoryStream {
    return new MemoryStream(
      this.iterateQuads({ subject, predicate, object, graph }),
    );
  }

  public getQuads(
    subject: rdfjs.Term | null = null,
    predicate: rdfjs.Term | null = null,
    object: rdfjs.Term | null = null,
    graph: rdfjs.Term | null = null,
  ): rdfjs.Quad[] {
    return [...this.iterateQuads({ subject, predicate, object, graph })];
  }

  /** iterateQuads yields matching quads in key order, one SQLite page at a time. */
  private *iterateQuads(
    pattern: SqliteQuadPattern,
  ): IterableIterator<rdfjs.Quad> {
    const pageSize = Math.max(
      1,
      Math.floor(this.options.matchPageSize ?? DEFAULT_SQLITE_MATCH_PAGE_SIZE),
    );
    let afterKey: QuadKey | undefined;

    let rows: Array<Record<string, string>>;
    do {
      const { sql, args } = buildMatchQuadsQuery(pattern, {
        afterKey,
        limit: pageSize,
      });
      rows = this.db.prepare(sql).all(...args) as typeof rows;

      for (const row of rows) {
        yield quadFromPayloadJson(row.payload);
      }

      const last = rows.at(-1);
      if (last) afterKey = [last.skey, last.pkey, last.okey, last.gkey];
    } while (rows.length === pageSize);
  }

  public countQuads(
    subject: rdfjs.Term | null = null,
    predicate: rdfjs.Term | null = null,
    object: rdfjs.Term | null = null,
    graph: rdfjs.Term | null = null,
  ): number {
    const { sql, args } = buildCountQuadsQuery({
      subject,
      predicate,
      object,
      graph,
    });
    const row = this.db.prepare(sql).get(...args) as
      { count: number | bigint } | null | undefined;
    return Number(row?.count ?? 0);
  }

  /**
   * removeMatches deletes the matching rows at once, whether or not the result
   * is read, and returns a stream of the removed quads. Only their payload
   * strings are held; each quad is parsed as the stream is consumed.
   */
  public removeMatches(
    subject: rdfjs.Term | null = null,
    predicate: rdfjs.Term | null = null,
    object: rdfjs.Term | null = null,
    graph: rdfjs.Term | null = null,
  ): MemoryStream {
    const { conditions, args } = buildSqliteQuadPatternWhereClause({
      subject,
      predicate,
      object,
      graph,
    });
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`DELETE FROM quads${where} RETURNING payload`)
      .all(...args) as Array<{ payload: string }>;
    return new MemoryStream(quadsFromRows(rows));
  }

  public deleteGraph(graph: rdfjs.Quad_Graph | string): MemoryStream {
    const graphTerm =
      typeof graph === "string" ? DataFactory.namedNode(graph) : graph;
    return this.removeMatches(null, null, null, graphTerm);
  }

  public get size(): number {
    return this.countQuads();
  }

  /** close releases the underlying database handle. */
  public close(): void {
    this.db.close();
  }

  /** insertQuad writes one row (upsert semantics). */
  public insertQuad(quad: rdfjs.Quad): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO quads (skey, pkey, okey, gkey, payload)" +
          " VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        termKey(quad.subject),
        termKey(quad.predicate),
        termKey(quad.object),
        termKey(quad.graph),
        quadToPayloadJson(quad),
      );
  }

  /** removeQuadByKey deletes one row by its four-position key. */
  public removeQuadByKey(key: QuadKey): void {
    this.db
      .prepare(
        "DELETE FROM quads WHERE skey = ? AND pkey = ? AND okey = ? AND gkey = ?",
      )
      .run(...key);
  }
}
