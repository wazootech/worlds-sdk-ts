import {
  SqlProvenanceStore,
  type SqlProvenanceStoreOptions,
} from "@wazootech/worlds-sqlite/sql-core";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";

/** D1ProvenanceStoreOptions scopes a D1ProvenanceStore. */
export interface D1ProvenanceStoreOptions extends SqlProvenanceStoreOptions {
  /** connection is the D1ConnectionDriver wrapping the D1 binding. */
  connection: D1ConnectionDriver;
}

/**
 * D1ProvenanceStore is the durable ProvenanceStore over D1's `provenance`
 * table: the shared SqlProvenanceStore over a D1 connection. Commits do not go
 * through `record`: they write their records in the same batch as the quads.
 */
export class D1ProvenanceStore extends SqlProvenanceStore {
  public constructor(options: D1ProvenanceStoreOptions) {
    super(options);
  }
}
