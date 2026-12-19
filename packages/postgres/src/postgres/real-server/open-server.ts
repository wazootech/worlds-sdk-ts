import postgres from "postgres";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";

/** SERVER_URL is the Postgres server these tests use. Without it they are skipped. */
export const SERVER_URL = process.env.WORLDS_POSTGRES_URL;

/** TestServer is one empty schema on the server, dropped when a test is done. */
export interface TestServer {
  /** connect opens another connection pool, as another process would. */
  connect: () => PostgresSql;
  close: () => Promise<void>;
}

/** openServer makes an empty schema that every connection it opens works in. */
export async function openServer(): Promise<TestServer> {
  const schema = `t_${crypto.randomUUID().replaceAll("-", "")}`;
  const quiet = { onnotice: () => {} };
  const admin = postgres(SERVER_URL!, { ...quiet, max: 1 });
  await admin.unsafe("CREATE EXTENSION IF NOT EXISTS vector");
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  const pools: PostgresSql[] = [];
  return {
    connect: () => {
      const connection = { search_path: `${schema},public` };
      // The documented way to pass a client in, so it has to type-check as is.
      const pool: PostgresSql = postgres(SERVER_URL!, { ...quiet, connection });
      pools.push(pool);
      return pool;
    },
    close: async () => {
      await Promise.all(pools.map((pool) => pool.end()));
      await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
