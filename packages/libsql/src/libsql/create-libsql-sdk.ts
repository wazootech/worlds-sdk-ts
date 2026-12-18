import type { Client as LibsqlClient } from "@libsql/client";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { DEFAULT_VECTOR_DIMENSIONS } from "@wazootech/worlds-sdk/search-index";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import type { WazooSparqlEngineOptions } from "@wazootech/sparql-engine";
import {
  LibsqlSearchIndex,
  LibsqlSearchIndexProjector,
} from "@/libsql/search-index/mod.ts";
import { LibsqlQuadStore } from "./quad-store/mod.ts";
import { HISTORY_OFF } from "@wazootech/worlds-sqlite/sql-core";
import { createLibsqlProvenance } from "./provenance/libsql-provenance.ts";

import type { LibsqlWorldsSdkBaseOptions } from "./libsql-sdk-base-options.ts";
import { LibsqlConnectionDriver } from "./libsql-connection-driver.ts";
import { LibsqlRdfjsStore } from "./rdfjs-store/mod.ts";
import { initializeLibsqlSchema } from "./initialize-libsql-schema.ts";
import { LibsqlSchemaBuilder } from "./schema/libsql-schema-builder.ts";
import { existingVectorDimensions } from "./schema/existing-vector-dimensions.ts";
import { LibsqlSearchQueryBuilder } from "./search-index/libsql-search-query-builder.ts";

/**
 * LibsqlWorldsSdkOptions configures LibSQL execution through LibsqlRdfjsStore and quad indexes.
 */
export interface LibsqlWorldsSdkOptions extends LibsqlWorldsSdkBaseOptions {
  /** client is the underlying LibSQL client pointing to the database. */
  client: LibsqlClient;
}

/**
 * createLibsqlWorldsSdk synthesizes a WorldsSdk for LibsqlRdfjsStore quad indexes.
 *
 * The factory assembles the three strategy objects internally: a
 * LibsqlConnectionDriver over the raw client, a LibsqlSchemaBuilder, and a
 * LibsqlSearchQueryBuilder. Callers pass the plain LibSQL client.
 */
export async function createLibsqlWorldsSdk(
  options: LibsqlWorldsSdkOptions,
): Promise<WorldsSdkInterface> {
  const vectorDimensions =
    options.vectorDimensions ??
    (await existingVectorDimensions(options.client)) ??
    DEFAULT_VECTOR_DIMENSIONS;
  const connection = new LibsqlConnectionDriver(options.client);
  const schema = new LibsqlSchemaBuilder(vectorDimensions);
  const searchQuery = new LibsqlSearchQueryBuilder(vectorDimensions);

  await initializeLibsqlSchema(
    connection,
    schema,
    options.provenance?.enabled === true,
  );

  const textSplitter =
    options.textSplitter ??
    new RecursiveCharacterTextSplitter({ chunkSize: 1000 });

  const searchIndex = new LibsqlSearchIndex({
    ...options,
    connection,
    searchQueryBuilder: searchQuery,
    textSplitter,
  });

  const searchIndexProjector = new LibsqlSearchIndexProjector({
    ...options,
    connection,
    searchQueryBuilder: searchQuery,
    textSplitter,
  });

  const libsqlRdfjsStore = new LibsqlRdfjsStore({
    connection,
    matchPageSize: options.matchPageSize,
  });

  const quadStore = new LibsqlQuadStore({
    ...options,
    connection,
    store: libsqlRdfjsStore,
    searchQueryBuilder: searchQuery,
    searchIndexProjector,
  });

  const sparqlEngine = new WazooSparqlEngine({
    // The engine wants addQuad/removeQuad on its store, but every update here
    // goes through createTransaction below, so the read-only store is enough.
    store: libsqlRdfjsStore as unknown as WazooSparqlEngineOptions["store"],
    createTransaction: () => quadStore.createTransaction(),
  });

  return new WorldsSdk({
    quadStore,
    searchIndex,
    sparqlEngine,
    ...(options.provenance?.enabled
      ? createLibsqlProvenance({
          connection,
          store: libsqlRdfjsStore,
          searchQueryBuilder: searchQuery,
          maxLookupChunkSize: options.maxLookupChunkSize,
          chains: options.provenance.history,
        })
      : { history: HISTORY_OFF }),
  });
}
