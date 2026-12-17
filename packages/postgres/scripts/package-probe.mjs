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

const { createPGliteSql } = await import(base);
const { createPostgresWorldsSdk } = await import(`${base}/sdk`);
const { PostgresRdfjsStore } = await import(`${base}/rdfjs-store`);
const { buildPostgresSchemaSql } = await import(`${base}/schema`);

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

// PGlite is Postgres in WebAssembly. check-package.ts deletes the project this
// runs in, and the database with it.
const dataDir = join(mkdtempSync(join(process.cwd(), "databases-")), "world");
let sql = await createPGliteSql({ dataDir });
const options = { embeddingService, vectorDimensions: 3 };
const writer = await createPostgresWorldsSdk({ sql, ...options });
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
await sql.end();

sql = await createPGliteSql({ dataDir });
const reader = await createPostgresWorldsSdk({ sql, ...options });
const hybrid = await reader.search({ query: "explores", topK: 5 });
const keywords = await createPostgresWorldsSdk({ sql });
const keyword = await keywords.search({ query: "bread" });
const sparql = await reader.sparql({
  query:
    "SELECT ?s ?p ?o WHERE { ?s ?p ?o FILTER(!isBlank(?s) && !isBlank(?o)) } ORDER BY ?s ?p",
});
// The blank node's name has no meaning, so the two facts about it are joined.
const joined = await reader.sparql({
  query:
    "PREFIX : <https://example.org/> SELECT ?city WHERE { :bob :home/:city ?city }",
});
const size = await new PostgresRdfjsStore({ sql }).countQuads();
await sql.end();
deepStrictEqual(warnings, []);
equal(size, 6);

const schema = buildPostgresSchemaSql({ vectorDimension: 3 });
console.log(
  JSON.stringify({ exports, hybrid, keyword, sparql, joined, size, schema }),
);
