// The behavior that check-package.ts compares between runtimes: write a world to
// a D1 database, open it again, and read it back. package-probe.mjs runs it on
// Node.js, Bun and Deno, and package-worker.mjs inside a Worker, so it uses only
// syntax and globals that all of them have.

/** embeddingService places a text by how often it has the letters a, e and o. */
const embeddingService = {
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => [..."aeo"].map((x) => text.split(x).length)),
    ),
};

/** createVectorize is a Vectorize binding that keeps its vectors in `stored`. */
export function createVectorize(stored = new Map()) {
  const score = (a, b) => 1 / (1 + Math.hypot(...a.map((x, i) => x - b[i])));
  return {
    stored,
    upsert: async (vectors) => {
      for (const vector of vectors) stored.set(vector.id, vector);
    },
    deleteByIds: async (ids) => {
      for (const id of ids) stored.delete(id);
    },
    query: async (vector, { topK, filter }) => {
      const matches = [...stored.values()]
        .filter(({ metadata }) => metadata.world_id === filter.world_id)
        .map(({ values, ...rest }) => ({
          ...rest,
          score: score(vector, values),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
      return { matches, count: matches.length };
    },
  };
}

/** openWorld opens the same world each time, with every optional feature on. */
function openWorld({ createCloudflareWorldsSdk }, database, vectorize) {
  return createCloudflareWorldsSdk({
    database,
    worldId: "world-1",
    embeddingService,
    vectorDimensions: 3,
    vectorize,
    inference: { enabled: true },
    provenance: { enabled: true },
  });
}

/** writeWorld imports a graph, then changes it with a SPARQL update. */
export async function writeWorld(module, database, vectorize) {
  const sdk = await openWorld(module, database, vectorize);
  await sdk.import({
    source: {
      kind: "serialized",
      contentType: "text/turtle",
      data: `@prefix : <https://example.org/> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
        :Dog rdfs:subClassOf :Animal . :rex a :Dog ; :bio "Explores caves" ; :age 3 .
        :bob :bio "Bakes bread"@en ; :home [ :floor 3 ] .`,
    },
    provenance: { writer: "importer", source: "scenario" },
  });
  await sdk.sparql({
    query:
      "PREFIX : <https://example.org/> DELETE { :rex :age ?o } INSERT { :rex :age 4 ; :owner :bob } WHERE { :rex :age ?o }",
    provenance: { writer: "updater" },
  });
}

/**
 * checkShapes opens a second world, gives it a SHACL shape, and returns how the
 * world rejects an update that breaks it.
 */
async function checkShapes({ createCloudflareWorldsSdk }, database) {
  const sdk = await createCloudflareWorldsSdk({
    database,
    worldId: "world-2",
    vectorDimensions: 3,
  });
  await sdk.sparql({
    query: `PREFIX sh: <http://www.w3.org/ns/shacl#> PREFIX : <https://example.org/>
      INSERT DATA { GRAPH <https://schema.wazoo.dev/ShapesGraph> {
        :DogShape a sh:NodeShape ; sh:targetClass :Dog ; sh:property :DogTag .
        :DogTag sh:path :tag ; sh:minCount 1 ; sh:pattern "^[A-Z]+$" } }`,
  });
  const add = (facts) =>
    sdk
      .sparql({
        query: `PREFIX : <https://example.org/> INSERT DATA { ${facts} }`,
      })
      .then(
        () => "stored",
        ({ name, violations }) => ({ name, violations }),
      );
  return {
    missing: await add(":rex a :Dog"),
    wrong: await add(':rex a :Dog ; :tag "rex"'),
    right: await add(':rex a :Dog ; :tag "REX"'),
  };
}

/** readWorld opens the world and returns everything it holds that is not random. */
export async function readWorld(module, database, vectorize) {
  const sdk = await openWorld(module, database, vectorize);
  const search = await sdk.search({ query: "explores", topK: 5 });
  const sparql = await sdk.sparql({
    query:
      "SELECT ?s ?p ?o WHERE { ?s ?p ?o FILTER(!isBlank(?s) && !isBlank(?o)) } ORDER BY ?s ?p ?o",
  });
  // The blank node's name is random, so the two facts about it are joined.
  const joined = await sdk.sparql({
    query:
      "PREFIX : <https://example.org/> SELECT ?floor WHERE { :bob :home/:floor ?floor }",
  });
  const { results } = await sdk.provenance({
    subject: { termType: "NamedNode", value: "https://example.org/rex" },
  });
  const writers = results
    .flatMap(({ records }) => records)
    .map(({ type, writer, source, supersedesQuadId }) =>
      JSON.stringify([type, writer, source, supersedesQuadId]),
    )
    .sort();
  const connection = new module.D1ConnectionDriver(database, {
    worldId: "world-1",
  });
  const store = new module.D1RdfjsStore({ connection, worldId: "world-1" });
  const size = await store.countQuads();
  const vectors = [...vectorize.stored.keys()].sort();
  const shapes = await checkShapes(module, database);
  return { search, sparql, joined, writers, size, vectors, shapes };
}
