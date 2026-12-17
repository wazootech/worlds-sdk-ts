import process from "node:process";
import { createClient } from "@libsql/client";
import type { Quad } from "@rdfjs/types";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createLibsqlWorldsSdk } from "@wazootech/worlds-libsql";
import {
  buildHexastorePerfFixtureChecksumInputs,
  computeHexastorePerfFixtureChecksum,
  ensureHexastorePerfCacheDirectoryExists,
  isBenchHexastorePerfFullScanEnabled,
  removeStaleHexastorePerfCacheFiles,
  resolveHexastorePerfDbCacheDirectory,
  resolveHexastorePerfDbCachePaths,
  tryResolveHexastorePerfCacheHit,
  writeHexastorePerfFixtureManifest,
} from "./perf-db-cache.ts";
import { bench } from "./bench.ts";
import { generateSyntheticQuads } from "./synthetic-data.ts";

/** selectiveSubjectIri is the grounded subject for subject-bound SPARQL benchmarks. */
export const selectiveSubjectIri = "urn:entity:0";

/** selectiveSparqlQuery exercises a subject-bound BGP (quad index-friendly). */
export const selectiveSparqlQuery = `SELECT ?p ?o WHERE { <${selectiveSubjectIri}> ?p ?o }`;

/** fullScanSparqlQuery exercises an unbound triple pattern with a small result cap. */
export const fullScanSparqlQuery =
  "SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 100";

/** SparqlQueryShape labels the SPARQL quad index perf query patterns. */
export type SparqlQueryShape = "selective" | "fullScan";

/** standardHexastorePerfQueryShapes is the default dev iteration set (subject-bound only). */
export const standardHexastorePerfQueryShapes = [
  "selective",
] as const satisfies readonly SparqlQueryShape[];

/** allHexastorePerfQueryShapes includes the unbound dev-scan shape (opt-in via BENCH_HEXASTORE_PERF_FULL_SCAN=1). */
export const allHexastorePerfQueryShapes = [
  "selective",
  "fullScan",
] as const satisfies readonly SparqlQueryShape[];

/**
 * resolveHexastorePerfQueryShapes returns query shapes for quad index perf bench registration.
 */
export function resolveHexastorePerfQueryShapes(): readonly SparqlQueryShape[] {
  return isBenchHexastorePerfFullScanEnabled()
    ? allHexastorePerfQueryShapes
    : standardHexastorePerfQueryShapes;
}

/** SparqlBackend labels the quad index wiring under test. */
export type SparqlBackend = "libsqlStore";

/** libsqlHexastorePerfBackends targets the production LibsqlRdfjsStore quad index path. */
export const libsqlHexastorePerfBackends = [
  "libsqlStore",
] as const satisfies readonly SparqlBackend[];

/** PreloadedSparqlFixture holds a warmed Client and its storage handle. */
export interface PreloadedSparqlFixture {
  /** client executes SPARQL against the preloaded corpus. */
  client: WorldsSdkInterface;
  /** databaseClient is set for libsqlStore fixtures. */
  databaseClient?: ReturnType<typeof createClient>;
}

/**
 * PreloadSparqlHexastorePerfOptions configures quad index perf module preload behavior.
 */
export interface PreloadSparqlHexastorePerfOptions {
  /** reuseFileCache enables on-disk fixtures for libsqlStore when BENCH_REUSE_DB=1. */
  reuseFileCache?: boolean;
}

/**
 * LibsqlHexastoreFixtureResult reports whether a libsqlStore fixture used the file cache.
 */
interface LibsqlHexastoreFixtureResult {
  /** fixture is the warmed SPARQL engine and database handle. */
  fixture: PreloadedSparqlFixture;
  /** cacheHit is true when an on-disk database was reused without re-import. */
  cacheHit: boolean;
}

/**
 * sparqlEngineCacheKey builds a stable map key for preloaded quad index perf fixtures.
 */
export function sparqlEngineCacheKey(
  backend: SparqlBackend,
  quadCount: number,
): string {
  return `${backend}:${quadCount}`;
}

/**
 * sparqlQueryForShape returns the SPARQL string for a quad index perf query shape.
 */
export function sparqlQueryForShape(queryShape: SparqlQueryShape): string {
  return queryShape === "selective"
    ? selectiveSparqlQuery
    : fullScanSparqlQuery;
}

/**
 * importCorpusIntoLibsqlHexastore persists quads into LibSQL without timing SPARQL execute.
 */
async function importCorpusIntoLibsqlHexastore(
  databaseClient: ReturnType<typeof createClient>,
  corpusQuads: Quad[],
): Promise<void> {
  const worldsClient = await createLibsqlWorldsSdk({
    client: databaseClient,
    searchIndexOnImport: "disabled",
  });
  await worldsClient.import({
    source: { kind: "quads", quads: corpusQuads },
  });
}

/**
 * openLibsqlHexastoreSparqlEngine wires the WazooSparqlEngine over an existing LibsqlRdfjsStore database.
 */
async function openLibsqlHexastoreSparqlEngine(
  databaseClient: ReturnType<typeof createClient>,
): Promise<PreloadedSparqlFixture> {
  const worldsClient = await createLibsqlWorldsSdk({
    client: databaseClient,
    searchIndexOnImport: "disabled",
  });
  return { databaseClient, client: worldsClient };
}

/**
 * createLibsqlHexastoreSparqlEngine wires the WazooSparqlEngine over LibsqlRdfjsStore (no N3 hydration).
 */
async function createLibsqlHexastoreSparqlEngine(
  corpusQuads: Quad[],
  options?: { reuseFileCache?: boolean },
): Promise<LibsqlHexastoreFixtureResult> {
  if (!options?.reuseFileCache) {
    const databaseClient = createClient({ url: ":memory:" });
    await importCorpusIntoLibsqlHexastore(databaseClient, corpusQuads);
    const fixture = await openLibsqlHexastoreSparqlEngine(databaseClient);
    return { fixture, cacheHit: false };
  }

  const quadCount = corpusQuads.length;
  const cachePaths = resolveHexastorePerfDbCachePaths(quadCount, "libsqlStore");
  const checksumInputs = buildHexastorePerfFixtureChecksumInputs(
    quadCount,
    "libsqlStore",
  );
  const expectedChecksum =
    await computeHexastorePerfFixtureChecksum(checksumInputs);

  const cacheHit = await tryResolveHexastorePerfCacheHit(
    cachePaths,
    expectedChecksum,
    quadCount,
  );

  if (cacheHit) {
    const databaseClient = createClient({ url: cachePaths.databaseFileUrl });
    const fixture = await openLibsqlHexastoreSparqlEngine(databaseClient);
    return { fixture, cacheHit: true };
  }

  await ensureHexastorePerfCacheDirectoryExists(
    resolveHexastorePerfDbCacheDirectory(),
  );
  await removeStaleHexastorePerfCacheFiles(cachePaths);

  const databaseClient = createClient({ url: cachePaths.databaseFileUrl });
  await importCorpusIntoLibsqlHexastore(databaseClient, corpusQuads);

  const manifest = {
    ...checksumInputs,
    checksum: expectedChecksum,
  };
  await writeHexastorePerfFixtureManifest(cachePaths.manifestPath, manifest);

  const fixture = await openLibsqlHexastoreSparqlEngine(databaseClient);
  return { fixture, cacheHit: false };
}

async function createSparqlEngineForBackend(
  _backend: SparqlBackend,
  corpusQuads: Quad[],
  preloadOptions?: PreloadSparqlHexastorePerfOptions,
): Promise<{ fixture: PreloadedSparqlFixture; cacheHit: boolean }> {
  const { fixture, cacheHit } = await createLibsqlHexastoreSparqlEngine(
    corpusQuads,
    { reuseFileCache: preloadOptions?.reuseFileCache },
  );
  return { fixture, cacheHit };
}

/**
 * preloadSparqlHexastorePerfFixtures builds corpus+engine fixtures at module load.
 * Generates synthetic quads once per scale and reuses the array across backends.
 */
export async function preloadSparqlHexastorePerfFixtures(
  perfScales: readonly number[],
  logPrefix: string,
  perfBackends: readonly SparqlBackend[],
  preloadOptions?: PreloadSparqlHexastorePerfOptions,
): Promise<Map<string, PreloadedSparqlFixture>> {
  const preloadedSparqlEngines = new Map<string, PreloadedSparqlFixture>();

  console.log(
    `Pre-populating SPARQL quad index perf engines (${logPrefix})...`,
  );

  for (const quadCount of perfScales) {
    const corpusGenerationLabel = `${logPrefix} generate ${quadCount} quads`;
    console.time(corpusGenerationLabel);
    const corpusQuads = generateSyntheticQuads(quadCount);
    console.timeEnd(corpusGenerationLabel);

    for (const backend of perfBackends) {
      const preloadLabel = `${logPrefix} ${backend} ${quadCount}`;
      console.time(preloadLabel);
      const { fixture, cacheHit } = await createSparqlEngineForBackend(
        backend,
        corpusQuads,
        preloadOptions,
      );
      console.timeEnd(preloadLabel);
      if (cacheHit) {
        console.log(`${preloadLabel} (cache hit)`);
      } else if (preloadOptions?.reuseFileCache) {
        console.log(`${preloadLabel} (imported to file cache)`);
      }
      preloadedSparqlEngines.set(
        sparqlEngineCacheKey(backend, quadCount),
        fixture,
      );
    }
  }

  console.log(`SPARQL quad index perf engines ready (${logPrefix}).`);
  return preloadedSparqlEngines;
}

/**
 * registerSparqlHexastorePerfUnloadCleanup closes database handles when the process exits.
 */
export function registerSparqlHexastorePerfUnloadCleanup(
  preloadedSparqlEngines: Map<string, PreloadedSparqlFixture>,
): void {
  process.once("exit", () => {
    for (const fixture of preloadedSparqlEngines.values()) {
      fixture.databaseClient?.close();
    }
  });
}

/**
 * registerSparqlHexastorePerfBenchmarks registers execute-only quad index perf benches.
 */
export function registerSparqlHexastorePerfBenchmarks(
  perfScales: readonly number[],
  preloadedSparqlEngines: Map<string, PreloadedSparqlFixture>,
  perfBackends: readonly SparqlBackend[],
  queryShapes: readonly SparqlQueryShape[] = resolveHexastorePerfQueryShapes(),
): void {
  for (const quadCount of perfScales) {
    for (const queryShape of queryShapes) {
      for (const backend of perfBackends) {
        const query = sparqlQueryForShape(queryShape);
        const cacheKey = sparqlEngineCacheKey(backend, quadCount);
        const fixture = preloadedSparqlEngines.get(cacheKey);
        if (!fixture) {
          throw new Error(`Missing preloaded SPARQL fixture: ${cacheKey}`);
        }
        bench(
          {
            name: `SPARQL Hexastore Perf: ${quadCount} quads | ${queryShape} | ${backend}`,
            group: `SPARQL Hexastore Perf (${quadCount})`,
          },
          () => fixture.client.sparql({ query }),
        );
      }
    }
  }
}
