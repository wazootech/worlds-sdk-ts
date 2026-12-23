import {
  D1ConnectionDriver,
  type D1DatabaseLike,
  type D1Result,
  type D1Statement,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import { applyD1Schema } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-lifecycle.ts";
import { type D1SchemaSetup, d1SchemaVariant } from "./d1-schema-setup.ts";

/** The variants this isolate has seen set up, per database. */
const seen = new WeakMap<object, Set<string>>();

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
    await applyD1Schema(plain, options.schemaBuilder, {
      worldId,
      requireDerivedColumn: options.requireDerivedColumn,
    });
    seen.set(key, (seen.get(key) ?? new Set()).add(variant));
  };
  if (!seen.get(key)?.has(variant)) await setUp();
  return new RepairingD1Connection(options.database, worldId, setUp);
}

/** RepairingD1Connection runs setup again when a statement finds it undone. */
class RepairingD1Connection extends D1ConnectionDriver {
  public constructor(
    database: D1DatabaseLike,
    worldId: string | undefined,
    private readonly setUp: () => Promise<void>,
  ) {
    super(database, { worldId });
  }

  public override execute<Row = Record<string, unknown>>(
    statement: D1Statement,
  ): Promise<D1Result<Row>> {
    return this.repairing(() => super.execute<Row>(statement));
  }

  public override batch(statements: readonly D1Statement[]): Promise<void> {
    return this.repairing(() => super.batch(statements));
  }

  private async repairing<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!/no such (table|column)|has no column named/.test(String(error))) {
        throw error;
      }
      await this.setUp();
      return await run();
    }
  }
}
