import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Result,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { applyD1Schema } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-lifecycle.ts";
import { type D1SchemaSetup, d1SchemaVariant } from "./d1-schema-setup.ts";
import { isD1SearchUsable } from "./d1-search-index-repair.ts";
import { D1SearchRepairingError } from "./d1-search-index-state.ts";

/** The variants this isolate has seen set up, per database, and whether with the world indexes. */
const seen = new WeakMap<object, Map<string, boolean>>();

/** D1SchemaMemoryOptions names the database to open and what it must hold. */
export interface D1SchemaMemoryOptions extends D1SchemaSetup {
  database: D1DatabaseLike;

  /** databaseKey stands for the database in memory (default `database`). */
  databaseKey?: object;
}

/**
 * openD1Database returns a connection to a database that is set up. It asks
 * the database once, then remembers the answer for as long as `databaseKey`
 * lives.
 *
 * A database emptied behind that key fails its next statement for want of a
 * table or column. The connection then runs setup and tries that statement
 * once more, which is safe: D1 applied none of it.
 *
 * While the search index can't be used, the database opens for its facts. It
 * is not remembered then, and each search looks again. A search also notices
 * an index that broke after the database was opened.
 */
export async function openD1Database(
  options: D1SchemaMemoryOptions,
): Promise<D1ConnectionDriver> {
  const key = options.databaseKey ?? options.database;
  const variant = d1SchemaVariant(options);
  const worldId = options.schemaBuilder.worldId;
  const plain = new D1ConnectionDriver(options.database, { worldId });
  const setUp = async () => {
    seen.get(key)?.delete(variant);
    const searchReady = await applyD1Schema(plain, options.schemaBuilder, {
      worldId,
      requireDerivedColumn: options.requireDerivedColumn,
    });
    if (searchReady) {
      const variants = seen.get(key) ?? new Map<string, boolean>();
      seen.set(key, variants.set(variant, plain.worldIndexed));
    }
    return searchReady;
  };
  const remembered = seen.get(key)?.get(variant);
  const searchReady = remembered !== undefined || (await setUp());
  if (remembered !== undefined) plain.worldIndexed = remembered;
  return new RepairingD1Connection(options.database, plain, setUp, searchReady);
}

/** RepairingD1Connection runs setup again when a statement finds it undone. */
class RepairingD1Connection extends D1ConnectionDriver {
  public constructor(
    database: D1DatabaseLike,
    private readonly plain: D1ConnectionDriver,
    private readonly setUp: () => Promise<boolean>,
    private searchReady: boolean,
  ) {
    super(database, { worldId: plain.worldId });
    this.worldIndexed = plain.worldIndexed;
  }

  public override execute<Row = Record<string, unknown>>(
    statement: D1Statement,
  ): Promise<D1Result<Row>> {
    return this.repairing([statement], () => super.execute<Row>(statement));
  }

  public override batch(statements: readonly D1Statement[]): Promise<void> {
    return this.repairing(statements, () => super.batch(statements));
  }

  private async repairing<T>(
    statements: readonly D1Statement[],
    run: () => Promise<T>,
  ): Promise<T> {
    let running: Promise<T> | undefined;
    // Only queries name the index: the triggers write to it.
    if (
      statements.some(({ sql }) => /^\s*(SELECT|WITH)\b.*chunks_fts/s.test(sql))
    ) {
      if (this.searchReady) {
        // Sent just before the search, so that the search doesn't wait for it.
        const usable = isD1SearchUsable(this.plain);
        running = run();
        running.catch(() => {});
        if (!(await usable)) this.searchReady = false;
      }
      if (!this.searchReady) {
        running = undefined;
        await this.setUpAgain();
        if (!this.searchReady) throw new D1SearchRepairingError();
      }
    }
    try {
      return await (running ?? run());
    } catch (error) {
      if (!/no such (table|column)|has no column named/.test(String(error))) {
        throw error;
      }
      await this.setUpAgain();
      // The triggers on chunks need the index, so a write fails without it.
      if (!this.searchReady && /chunks_fts/.test(String(error))) {
        throw new D1SearchRepairingError({ cause: error });
      }
      return await run();
    }
  }

  private async setUpAgain(): Promise<void> {
    this.searchReady = await this.setUp();
    this.worldIndexed = this.plain.worldIndexed;
  }
}
