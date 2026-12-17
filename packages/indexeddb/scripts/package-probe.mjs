// Loads every export of the installed package and uses the main ones, then
// prints what it saw as one line of JSON. check-package.ts runs this same file
// on Node.js, Bun and Deno and compares the lines, so it uses only syntax and
// globals that all three have.
//
// Usage: <runtime> package-probe.mjs <package specifier> <subpath,subpath,…>
import "fake-indexeddb/auto";
import { deepStrictEqual, equal } from "node:assert/strict";
import process from "node:process";

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}

const { createIndexeddbWorldsSdk } = await import(`${base}/sdk`);
const { IndexeddbStore } = await import(`${base}/rdfjs-store`);

/** hybrid turns on the chunked index, with made-up vectors of three letter counts. */
const hybrid = {
  textSplitter: {
    createDocuments: (texts, metadatas) =>
      Promise.resolve(
        texts.flatMap((text, i) =>
          text
            .split(". ")
            .map((pageContent) => ({ pageContent, metadata: metadatas[i] })),
        ),
      ),
  },
  embeddingService: {
    embed: (texts) =>
      Promise.resolve(
        texts.map((text) => [..."aeo"].map((x) => text.split(x).length)),
      ),
  },
  vectorDimensions: 3,
};

/** useDatabase writes a database, opens it again, and returns what it holds. */
async function useDatabase(dbName, search) {
  const writer = await createIndexeddbWorldsSdk({ dbName, ...search });
  await writer.import({
    source: {
      kind: "serialized",
      contentType: "text/turtle",
      data: '@prefix : <https://example.org/> . :alice :bio "Explores caves. Draws maps" ; :age 41 . :bob :bio "Bakes bread"@en .',
    },
  });
  await writer.sparql({
    query:
      'PREFIX : <https://example.org/> DELETE { :alice :age ?o } INSERT { :alice :age 42 ; :pet "Rex" } WHERE { :alice :age ?o }',
  });

  const reader = await createIndexeddbWorldsSdk({ dbName, ...search });
  const found = await reader.search({ query: "explores", topK: 5 });
  const sparql = await reader.sparql({
    query: "SELECT ?s ?p ?o WHERE { ?s ?p ?o } ORDER BY ?s ?p",
  });
  const store = new IndexeddbStore({ dbName });
  equal((await store.getQuads()).length, 4);
  return { found, sparql };
}

const indexed = await useDatabase("indexed", hybrid);
const scanned = await useDatabase("scanned", {});
deepStrictEqual(scanned.sparql, indexed.sparql);
console.log(JSON.stringify({ exports, ...indexed, scanned: scanned.found }));
