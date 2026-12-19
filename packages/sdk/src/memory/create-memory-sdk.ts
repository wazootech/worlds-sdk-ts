import { WorldsSdk } from "@/client/client.ts";
import {
  type ProvenanceOptions,
  sparqlTransaction,
} from "@/client/quad-store/mod.ts";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@/rdfjs/mod.ts";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";

/** CreateMemoryWorldsSdkOptions configures createMemoryWorldsSdk. */
export interface CreateMemoryWorldsSdkOptions {
  /**
   * provenance turns provenance on, as in every store. Off by default:
   * `provenance()` and every history call reject.
   */
  provenance?: ProvenanceOptions;

  /** history turns history on from the start (see WorldsSdk.startHistory). It needs provenance. */
  history?: boolean;
}

/**
 * createMemoryWorldsSdk builds a portable in-memory WorldsSdk backed by the Wazoo
 * engine's MemoryStore (the in-memory baseline, per the durable-backend map's
 * consolidation decision, wazootech/workspace#74).
 *
 * It is the shared parity reference and proving ground for the family: the
 * @wazootech/worlds-sdk/testing harness (runParitySuite) and every backend's phase-4
 * parity suite can use it as a zero-dependency, in-memory reference — no
 * libsql checkout or private test double required. It wires the same WorldsSdk
 * facade the durable backends expose (quad store + SPARQL + search over one
 * shared RDF/JS store), so a backend that matches it matches the family.
 *
 * The store is owned by the WorldsSdk: each call returns an independent, fresh
 * topology. Use a factory (`() => createMemoryWorldsSdk()`) where each case needs
 * an isolated world.
 */
export function createMemoryWorldsSdk(
  options?: CreateMemoryWorldsSdkOptions,
): WorldsSdk {
  const store = new MemoryStore();
  const quadStore = new RdfjsQuadStore({
    store,
    provenance: options?.provenance,
    history: options?.history,
  });
  return new WorldsSdk({
    quadStore,
    // SPARQL UPDATE commits through the quad store, so with provenance on it
    // records provenance as imports do.
    sparqlEngine: new WazooSparqlEngine({
      store,
      createTransaction: () => sparqlTransaction(quadStore.createTransaction()),
    }),
    searchIndex: new RdfjsSearchIndex(store),
  });
}
