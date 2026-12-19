import { test } from "node:test";
import postgres from "postgres";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/**
 * SERVER_URL is the Postgres server, or the pooler in front of one, that these
 * tests use. Without it they are skipped. Its user must be able to create databases.
 */
export const SERVER_URL = process.env.WORLDS_POSTGRES_URL;

/** TestServer is one empty database on the server, dropped when a test is done. */
export interface TestServer {
  /** connect opens another connection pool, as another process would. */
  connect: () => PostgresSql;
  close: () => Promise<void>;
}

/**
 * openServer makes an empty database for one test. A schema would need a
 * `search_path` on every connection, and PgBouncer refuses that startup
 * parameter, so each test gets a database instead.
 */
export async function openServer(): Promise<TestServer> {
  const database = `t_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = postgres(SERVER_URL!, { max: 1 });
  await admin.unsafe(`CREATE DATABASE ${database}`);
  const pools: PostgresSql[] = [];
  return {
    connect: () => {
      // The documented way to pass a client in, so it has to type-check as is.
      const pool: PostgresSql = postgres(SERVER_URL!, {
        database,
        onnotice: () => {},
      });
      pools.push(pool);
      return pool;
    },
    close: async () => {
      await Promise.all(pools.map((pool) => pool.end()));
      // A pooler keeps its own connections open, which FORCE closes.
      await admin.unsafe(`DROP DATABASE ${database} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** onServer runs a test in its own database, and skips it without a server. */
export function onServer(
  name: string,
  run: (server: TestServer) => Promise<void>,
): void {
  test(`real Postgres: ${name}`, { skip: !SERVER_URL }, async () => {
    const server = await openServer();
    try {
      await run(server);
    } finally {
      await server.close();
    }
  });
}
