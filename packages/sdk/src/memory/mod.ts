/**
 * The @wazootech/worlds-sdk/memory subpath exports the portable in-memory WorldsSdk — the
 * durable-backend family's shared parity reference (wazootech/workspace#74).
 * createMemoryWorldsSdk wires the engine's MemoryStore into the standard WorldsSdk facade
 * (RdfjsQuadStore + RdfjsSearchIndex + WazooSparqlEngine over one shared
 * store), so the @wazootech/worlds-sdk/testing harness and every backend's phase-4
 * parity suite can run against a zero-dependency in-memory reference.
 */
export * from "./create-memory-sdk.ts";
