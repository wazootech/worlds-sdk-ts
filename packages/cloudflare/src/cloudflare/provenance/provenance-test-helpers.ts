import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { Quad } from "@rdfjs/types";
import type { ImportRequest } from "@wazootech/worlds-sdk/quad-store";
import type { CloudflareWorldsSdkOptions } from "@/cloudflare/create-cloudflare-sdk.ts";
import { createCloudflareWorldsSdk } from "@/cloudflare/create-cloudflare-sdk.ts";
import type { D1DatabaseLike } from "@/cloudflare/d1/d1-connection-driver.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { D1ProvenanceStore } from "./mod.ts";

export const EX = "http://example.org/";
export const iri = (name: string) => DataFactory.namedNode(EX + name);

/** fact builds `ex:s ex:p "o"` in the default graph. */
export function fact(s: string, p: string, o: string): Quad {
  return DataFactory.quad(iri(s), iri(p), DataFactory.literal(o));
}

/** importOf wraps quads in an import request. */
export function importOf(
  quads: Quad[],
  rest: Omit<ImportRequest, "source"> = {},
): ImportRequest {
  return { source: { kind: "quads", quads }, ...rest };
}

/** openWorld opens an SDK with provenance on, over a shared test database. */
export async function openWorld(
  substrate: TestD1,
  options: Partial<CloudflareWorldsSdkOptions> = {},
) {
  const sdk = await createCloudflareWorldsSdk({
    database: substrate.database,
    searchIndexOnImport: "disabled",
    provenance: { enabled: true },
    ...options,
  });
  const store = new D1ProvenanceStore({
    connection: substrate.connection,
    worldId: options.worldId,
  });
  return { sdk, store };
}

/** withD1 runs a test against a throwaway database. */
export async function withD1(run: (substrate: TestD1) => Promise<void>) {
  const substrate = await createTestD1();
  try {
    await run(substrate);
  } finally {
    await substrate.dispose();
  }
}

/** failBatch rejects the `nth` write batch (from 0) and counts the batches sent. */
export function failBatch(database: D1DatabaseLike, nth: number) {
  const state = { sent: 0 };
  const failing: D1DatabaseLike = {
    prepare: (sql) => database.prepare(sql),
    exec: (sql) => database.exec(sql),
    batch: (statements) => {
      if (state.sent++ === nth) return Promise.reject(new Error("injected"));
      return database.batch(statements);
    },
  };
  return { database: failing, state };
}

/** holdBatch keeps back the `nth` write batch (from 0) until `release` is called. */
export function holdBatch(database: D1DatabaseLike, nth = 0) {
  let release = () => {};
  let reach = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<void>((resolve) => (reach = resolve));
  let sent = 0;
  const holding: D1DatabaseLike = {
    prepare: (sql) => database.prepare(sql),
    exec: (sql) => database.exec(sql),
    batch: async (statements) => {
      if (sent++ === nth) {
        reach();
        await released;
      }
      return await database.batch(statements);
    },
  };
  return { database: holding, reached, release };
}

/**
 * disagreements lists the quads whose latest record contradicts the store: a
 * "write" for a quad that is gone, or a "remove" for one that is there.
 */
export async function disagreements(substrate: TestD1): Promise<string[]> {
  const stored = await substrate.connection.execute<{ quad_id: string }>({
    sql: "SELECT quad_id FROM quads",
  });
  const present = new Set(stored.rows.map((row) => row.quad_id));
  const latest = new Map<string, string>();
  const records = await new D1ProvenanceStore(substrate).list();
  for (const record of records) latest.set(record.quadId, record.type!);
  const wrong = [...latest]
    .filter(([id, type]) => present.has(id) !== (type === "write"))
    .map(([id, type]) => `${type} ${id}`);
  const missing = [...present].filter((id) => !latest.has(id));
  return [...wrong, ...missing.map((id) => `no record ${id}`)];
}
