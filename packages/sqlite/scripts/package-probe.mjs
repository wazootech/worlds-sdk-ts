// Loads every export of the installed package and uses the main ones, then
// prints what it saw as one line of JSON. check-package.ts runs this same file
// on Node.js, Bun and Deno and compares the lines, so it uses only syntax and
// globals that all three have.
//
// Usage: <runtime> package-probe.mjs <package specifier> <subpath,subpath,…>
import { deepStrictEqual, equal } from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}

const { createSqliteWorldsSdk, SqliteStore } = await import(base);
const { buildKeywordFtsStatement, sanitizeFtsQuery } = await import(
  `${base}/sql-core`
);

// A missing sqlite-vec only logs a warning, and search then skips the vectors.
// Here that is a failure.
const warnings = [];
console.warn = (message) => warnings.push(message);

/** embeddingService places a text by how often it has the letters a, e and o. */
const embeddingService = {
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => [..."aeo"].map((x) => text.split(x).length)),
    ),
};
// check-package.ts deletes the project this runs in. Deleting the files here fails
// on Windows, because Bun keeps a closed `bun:sqlite` file open until it exits.
const folder = mkdtempSync(join(process.cwd(), "databases-"));

/**
 * useFile writes a database file, opens it again, and returns what it holds.
 * `createHandle` picks the SQLite driver. Without it the package opens
 * `node:sqlite`.
 */
async function useFile(name, createHandle) {
  const path = join(folder, `${name}.sqlite`);
  const options = { path, createHandle, embeddingService, vectorDimensions: 3 };
  const writer = await createSqliteWorldsSdk(options);
  await writer.import({
    source: {
      kind: "serialized",
      contentType: "text/turtle",
      data: '@prefix : <https://example.org/> . :alice :bio "Explores caves" ; :age 41 . :bob :bio "Bakes bread"@en .',
    },
  });
  await writer.sparql({
    query:
      'PREFIX : <https://example.org/> DELETE { :alice :age ?o } INSERT { :alice :age 42 ; :pet "Rex" } WHERE { :alice :age ?o }',
  });
  writer.close();

  const reader = await createSqliteWorldsSdk(options);
  const search = await reader.search({ query: "explores", topK: 5 });
  const sparql = await reader.sparql({
    query: "SELECT ?s ?p ?o WHERE { ?s ?p ?o } ORDER BY ?s ?p",
  });
  reader.close();

  const store = new SqliteStore({ path, createHandle });
  const size = store.size;
  store.close();
  return { search, sparql, size };
}

const stored = await useFile("node");
if (process.versions.bun) {
  const { Database } = await import("bun:sqlite");
  deepStrictEqual(await useFile("bun", (path) => new Database(path)), stored);
}
deepStrictEqual(warnings, []);
equal(stored.size, 4);

const plan = buildKeywordFtsStatement({
  sanitizedQuery: sanitizeFtsQuery("the caves"),
  limit: 5,
  whereFilter: "",
  filterArgs: [],
});
console.log(JSON.stringify({ exports, ...stored, plan }));
