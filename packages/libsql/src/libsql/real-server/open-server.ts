import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Client, type Config, createClient } from "@libsql/client";

/** Environment is the variables that choose the database. */
type Environment = Record<string, string | undefined>;

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * serverConfig reads the database these tests use from the environment, or
 * returns undefined when none is set.
 *
 * WARNING: the tests DROP EVERY TABLE in that database, many times. So a URL
 * that isn't on this machine is refused unless WORLDS_LIBSQL_DROP_ALL_TABLES is
 * "yes". Only ever use a database made for these tests.
 */
export function serverConfig(
  environment: Environment = process.env,
): Config | undefined {
  const url = environment.WORLDS_LIBSQL_URL;
  if (!url) return undefined;
  const { hostname } = new URL(url);
  if (
    !LOCAL_HOSTS.includes(hostname) &&
    environment.WORLDS_LIBSQL_DROP_ALL_TABLES !== "yes"
  ) {
    throw new Error(
      `These tests drop every table in the database at ${hostname}. If it was ` +
        "made for these tests, set WORLDS_LIBSQL_DROP_ALL_TABLES=yes.",
    );
  }
  return { url, authToken: environment.WORLDS_LIBSQL_TOKEN };
}

const config = serverConfig();

/** skip is true when no server is set, so its tests are skipped. */
export const skip = !config;

/** connect opens another client of the server, as another process would. */
export function connect(): Client {
  return createClient(config!);
}

/** emptied DROPS EVERY TABLE on the server, so the next test starts clean. */
export async function emptied(): Promise<Client> {
  const client = connect();
  // Virtual tables go first: dropping one drops the shadow tables it owns.
  const { rows } = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'" +
      " AND name NOT LIKE 'libsql_%' AND name NOT LIKE '\\_%' ESCAPE '\\'" +
      " ORDER BY sql LIKE 'CREATE VIRTUAL%' DESC",
  );
  for (const { name } of rows) {
    if (/_shadow$|^chunks_fts_/.test(String(name))) continue;
    await client.execute(`DROP TABLE IF EXISTS "${String(name)}"`);
  }
  return client;
}

/** Replica is an embedded replica of the server in a folder of its own. */
export interface Replica {
  client: Client;
  close: () => Promise<void>;
}

/** openReplica opens a local file that syncs from the server and sends it writes. */
export async function openReplica(): Promise<Replica> {
  const folder = await mkdtemp(join(tmpdir(), "worlds-replica-"));
  const { url, authToken } = config!;
  const client = createClient({
    url: `file:${join(folder, "replica.db")}`,
    // Replication runs over HTTP, also when the tests use a WebSocket.
    syncUrl: url.replace(/^ws/, "http"),
    authToken,
  });
  await client.sync();
  return {
    client,
    close: async () => {
      client.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
