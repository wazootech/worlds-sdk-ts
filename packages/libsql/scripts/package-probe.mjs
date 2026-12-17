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
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}

const { createLibsqlWorldsSdk, LibsqlConnectionDriver } = await import(base);
const { LibsqlRdfjsStore } = await import(`${base}/rdfjs-store`);
const { sanitizeFtsQuery } = await import(`${base}/search-index`);

// When the vectors fail, search logs a warning and continues without them. Here
// that is a failure.
const warnings = [];
console.warn = (message) => warnings.push(message);

/** embeddingService places a text by how often it has the letters a, e and o. */
const embeddingService = {
  embed: (texts) =>
    Promise.resolve(
      texts.map((text) => [..."aeo"].map((x) => text.split(x).length)),
    ),
};

/** useDatabase writes to a database, opens it again, and returns what it holds. */
async function useDatabase(url, reopen) {
  const options = { embeddingService, vectorDimensions: 3 };
  let client = createClient({ url });
  const writer = await createLibsqlWorldsSdk({ client, ...options });
  await writer.import({
    source: {
      kind: "serialized",
      contentType: "text/turtle",
      data: '@prefix : <https://example.org/> . :alice :bio "Explores caves" ; :age 41 . :bob :bio "Bakes bread"@en ; :home [ :city "Turin" ] .',
    },
  });
  await writer.sparql({
    query:
      'PREFIX : <https://example.org/> DELETE { :alice :age ?o } INSERT { :alice :age 42 ; :pet "Rex" } WHERE { :alice :age ?o }',
  });
  if (reopen) {
    client.close();
    client = createClient({ url });
  }

  const reader = await createLibsqlWorldsSdk({ client, ...options });
  const search = await reader.search({ query: "explores", topK: 5 });
  const sparql = await reader.sparql({
    query:
      "SELECT ?s ?p ?o WHERE { ?s ?p ?o FILTER(!isBlank(?s) && !isBlank(?o)) } ORDER BY ?s ?p",
  });
  // The blank node's name is random, so the two facts about it are joined.
  const joined = await reader.sparql({
    query:
      "PREFIX : <https://example.org/> SELECT ?city WHERE { :bob :home/:city ?city }",
  });
  const connection = new LibsqlConnectionDriver(client);
  const size = await new LibsqlRdfjsStore({ connection }).countQuads();
  client.close();
  return { search, sparql, joined, size };
}

// check-package.ts deletes the project this runs in, and the file with it.
const folder = mkdtempSync(join(process.cwd(), "databases-"));
const file = pathToFileURL(join(folder, "world.db")).href;
const stored = await useDatabase(file, true);
deepStrictEqual(await useDatabase(":memory:", false), stored);
deepStrictEqual(warnings, []);
equal(stored.size, 6);

const query = sanitizeFtsQuery("the caves");
console.log(JSON.stringify({ exports, ...stored, query }));
