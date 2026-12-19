<p align="center">
  <a href="https://docs.wazoo.dev">
    <img src="https://wazoo.dev/assets/wazoo.svg" alt="Wazoo Worlds" width="120" />
  </a>
  <br /><br />
  <em>IndexedDB durable backend for Worlds — RDF/JS quad store, hybrid search, and SDK factory, browser-native.</em>
  <br /><br />
  <a href="https://www.npmjs.com/package/@wazootech/worlds-indexeddb"><img src="https://img.shields.io/npm/v/%40wazootech%2Fworlds-indexeddb" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@wazootech/worlds-indexeddb"><img src="https://img.shields.io/npm/dm/%40wazootech%2Fworlds-indexeddb" alt="npm downloads" /></a>
  <a href="https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/indexeddb"><img src="https://img.shields.io/badge/GitHub-black?logo=github" alt="GitHub" /></a>
</p>

A browser-native, durable backend for
[`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk) —
the same role `@wazootech/worlds-sqlite` plays server-side. Provides an RDF/JS quad store over IndexedDB, hybrid search (TF-IDF + optional cosine vector
similarity, fused with RRF), and a `createIndexeddbWorldsSdk` factory that wires
the full Worlds SDK facade.

## Install

### Package managers

```sh
npm install @wazootech/worlds-indexeddb @wazootech/sparql-engine
bun add @wazootech/worlds-indexeddb @wazootech/sparql-engine
deno add npm:@wazootech/worlds-indexeddb npm:@wazootech/sparql-engine
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

Versions up to 0.3.3 were published on JSR as `@worlds/indexeddb`. Only the name, the
registry and the license changed: every import path and export is the same, and so
is the stored data. Move every Wazoo package in an app at once, because an app that
mixes old and new names loads two copies of the SPARQL engine, and two copies can
merge unrelated blank nodes in stored data.

### CDN (browser / no build step)

[esm.sh](https://esm.sh) serves npm packages as ES modules — no install, no
bundler needed.

```html
<script type="importmap">
  {
    "imports": {
      "@wazootech/worlds-indexeddb": "https://esm.sh/@wazootech/worlds-indexeddb"
    }
  }
</script>
<script type="module">
  import { createIndexeddbWorldsSdk } from "@wazootech/worlds-indexeddb";
</script>
```

Add a version to the address, such as `@wazootech/worlds-indexeddb@<version>`, so that a new
release can't change your page.

## Usage

### Basic: quad store + SPARQL

```typescript
import { IndexeddbStore } from "@wazootech/worlds-indexeddb/rdfjs-store";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";

const store = new IndexeddbStore({ dbName: "wazoo-playground" });
const engine = new WazooSparqlEngine({
  store,
  createTransaction: () => store.createTransaction(),
});

const result = await engine.execute({
  query: "SELECT ?s ?p ?o WHERE { ?s ?p ?o }",
});
```

### Full client: quad store + hybrid search + SPARQL

```typescript
import { createIndexeddbWorldsSdk } from "@wazootech/worlds-indexeddb/sdk";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

import { UniversalSentenceEncoderEmbeddingService } from "@wazootech/worlds-sdk/tfjs-use";

// USE lite runs entirely in-browser via TF.js — no API key, no server.
// The model (~6 MB) downloads from TF Hub on first use and is cached.
const embeddingService = new UniversalSentenceEncoderEmbeddingService();

// textSplitter enables TF-IDF keyword search over chunked literals.
// embeddingService adds 512-d cosine vector similarity — both together
// give hybrid search fused with Reciprocal Rank Fusion (k=60).
// Without either, falls back to scan-based keyword search.
const sdk = await createIndexeddbWorldsSdk({
  dbName: "wazoo-playground",
  textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
  embeddingService,
  vectorDimensions: 512,
  // Write search chunks as data is imported or updated ("incremental" is the
  // default). Use "disabled" to write chunks only in sdk.reindex().
  searchIndexOnImport: "incremental",
});

await sdk.import({
  source: {
    kind: "serialized",
    data: `<http://example.com/alice> <http://example.com/knows> <http://example.com/bob> .`,
    contentType: "text/turtle",
  },
});

const [searchResult, sparqlResult] = await Promise.all([
  sdk.search({ query: "alice" }),
  sdk.sparql({
    query: `SELECT ?o WHERE { <http://example.com/alice> <http://example.com/knows> ?o }`,
  }),
]);
```

## Development

This package lives in the Worlds core workspace. From the repository root:

```bash
bun install
bun run ci   # format, lint, build, type check and tests
```

`bun run build && bun run check:package` builds the npm package, installs it in an
empty project, and uses it on Node.js, Bun and Deno with a fake IndexedDB. All
three must be on your PATH. CI runs it on Linux and Windows.

After writing tests, run `bun run mutation --mutate src/indexeddb/schema.ts` on the
source files they cover, one by one or with commas. Add `:10-40` to a path to check
only those lines. Stryker changes the code in small ways and lists each change that
no test noticed ("Survived"). Read that list: each one is a gap in the tests, or a
change that makes no difference. Don't write a test just to raise the score, and
don't run it in CI.

`scripts/package-exports.json` lists every exported name: update it when you add or
remove one on purpose. Nothing is bundled into `dist/`, and `deps` in
`tsdown.config.ts` fails the build if that changes.

## Releases

This package releases with the rest of the Worlds core at one shared version;
see [Releases](../sdk/README.md#releases).
Versions before 0.16.0 were published from the old `wazootech-archive/worlds-indexeddb` repository.

## Design notes

- **No storage dependencies** — the IndexedDB API is a browser builtin. Apart from
  `@wazootech/worlds-sdk` and `@wazootech/sparql-engine`, the only imports from npm are type-only
  (`@rdfjs/types`) and dev/test-only
  (`fake-indexeddb` powers the test substrate — Deno, Bun and Node have no native IndexedDB).
- **Storage layout (sparql-engine#163)** — one object store keyed by a composite
  quad key (the four position term keys joined by NUL), with per-position
  indexes; quads differing only by graph never collide.
- **match() access-path selection** — each bound position index is counted and
  the smallest is scanned, with the remaining positions filtered by
  `sameRdfTerm` (System R selection, the engine's `probeQuadIndex` idea).
- **True atomicity for free** — buffered patches (SPARQL updates, SDK imports)
  apply inside a single IndexedDB readwrite transaction: crash-safe and durable
  by construction; `applyPatch` clears first for replace-mode imports.
- **Term identity** — row keys are the engine's `termKey`
  (`@wazootech/sparql-engine/term`), the same keys the sqlite and postgres
  stores use.
- **Hybrid search (phase 2)** — `textSplitter` enables TF-IDF keyword search
  over chunked literals; `embeddingService` adds cosine vector similarity; both
  together give hybrid search fused with Reciprocal Rank Fusion (k=60, matching
  the libsql reference). The bundled `UniversalSentenceEncoderEmbeddingService`
  (512-d) runs entirely in-browser via TF.js with no API key. With only
  `textSplitter`, search is keyword-only. With neither, falls back to the
  scan-based `RdfjsSearchIndex`. `searchIndexOnImport` (needs `textSplitter`)
  decides when chunks are written: `"incremental"` (the default, as in every
  worlds backend) in every commit (imports and SPARQL updates), `"deferred"` the
  same except imports, which rebuild once afterwards, and `"disabled"` writes no
  chunks on commit, so only `sdk.reindex()` writes them (a commit still drops
  the chunks of the quads it deletes or wipes, in every mode, as the SQL
  backends do, so no chunk row is orphaned). Chunks are embedded before the
  write, and the quads and their chunks are written in one IndexedDB
  transaction, so a commit is atomic: an embedding failure (which always
  rejects, as on every worlds backend; there is no keyword-only fallback) or a
  failed write leaves the prior quads and chunks untouched. Embedding cannot run
  inside the transaction, since IndexedDB transactions auto-commit across an
  await of a non-IndexedDB promise.
- **Provenance and history** — off by default, as in every store. With
  `createIndexeddbWorldsSdk({ dbName, provenance: { enabled: true } })`, every
  commit (imports and SPARQL updates) writes its provenance records to a
  `provenance` object store in the same IndexedDB transaction as its quads, so
  a failed commit records nothing. `IdbProvenanceStore` reads them back. What a
  commit records is the SDK's (`planPatchProvenance`): only real changes, one
  commit ID per commit. History (`startHistory`, `stateAt`) keeps its start
  mark in `history_start` and, in the same transaction as each commit, the text
  of removed facts in `history_removed` (`IdbHistory`), as the SQL stores keep
  their `history_start` and `history_removed` tables. Records and history
  survive reopening the database. Without provenance, `provenance()` and every
  history call reject, and a write turns off any history another SDK started
  on the database, since no past state would be complete.
- **Async surface** — IndexedDB is inherently asynchronous: `match()` returns an
  async cursor-backed RDF/JS stream (the engine and SDK already read async
  streams), `countQuads()`/`getQuads()` return promises, and `size` is a live
  count refreshed after each write transaction.
- **Converged with the SQL core** (worlds-sdk-ts#265) — the behaviors below
  match `@wazootech/worlds-sqlite`'s shared commit and rebuild, and
  `idb-sql-parity.test.ts` keeps them red-on-drift: a scoped reindex
  (`include`/`exclude`, on the request or the options) replaces only the chunk
  rows of the in-scope quads and clears nothing, while an unscoped one replaces
  the whole chunk store; `processedQuadCount` counts every stored quad scanned
  (in scope or not) and `chunkRowCount` the rows written; a commit applies the
  same `include`/`exclude` filter as a reindex
  (`createIndexeddbWorldsSdk({ include, exclude })`), so an out-of-scope quad is
  neither stored nor projected; and a commit deletes the chunk rows of deleted
  or wiped quads in the same transaction even when `searchIndexOnImport` is
  `"disabled"`; and a reindex writes page by page, one transaction per page, and
  is rerunnable, as the SQL rebuild does. It is not all-or-nothing: a failure
  part way leaves earlier pages indexed (and, unscoped, the old rows already
  cleared) until it is run again, while an embedding failure on the first page
  changes nothing. Memory stays bounded to one page.
- **Deliberate differences from the SQL backends** — the reindex runs through
  the shared `rebuildSearchIndex` loop, and `IndexeddbStore` pages quads with a
  cursor (like SQL's keyset paging) while other stores are still read once
  through `match()`; and the default page sizes differ (1000 here, 500 in SQL).
  Not verified against SQL: how `ftsValueOf` and `vectorDimensions` are applied
  (here the chunk text is lowercased for keyword scoring, embeddings use the
  original text, and `vectorDimensions` is not forwarded to the projector).

## License

[MIT](LICENSE). Versions up to 0.3.3, on JSR, are WTFPL.
