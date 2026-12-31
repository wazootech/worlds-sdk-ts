# Changelog

## 0.16.16

### Patch Changes

- 3d1ed41: The packages now need `@wazootech/sparql-engine` 0.6.1 or later. Some queries return different results with it, such as those with invalid numbers, relative IRIs or annotations: read its [release notes](https://github.com/wazootech/sparql-engine/blob/main/CHANGELOG.md) and check a copy of your data first. If your app installs the engine itself, move it to 0.6.1 in the same step, so that only one copy is loaded.

## 0.16.15

### Patch Changes

- 5748b74: Keyword search now finds a text that holds any word of the query, instead of requiring every word. "payment timeout" finds "a timeout may still charge the card", and texts that match more of the query rank higher. In-memory search now matches whole words too, instead of the whole query as one piece of text, and respects `topK` and `minScore`. A query searches for at most 32 distinct words.
- 2ba7936: The streams that the stores return from `match()` have `pause()` and `resume()`, as Node.js streams do. A paused stream asks its store for nothing more, so a reader that has seen enough for now can go on later without reading anything twice.

## 0.16.14

### Patch Changes

- 5893946: `SHAPES_GRAPH` is now <https://schema.wazoo.dev/ShapesGraph>, and facts that only several graphs together entail are stored in <https://schema.wazoo.dev/DerivedGraph>. Shapes and inferred facts at the older addresses still work. Update every app that shares a database to 0.16.13 or later first: earlier versions don't check shapes at the new address, and don't remove inferred facts from it.

## 0.16.13

### Patch Changes

- 826f5a0: SHACL shapes at `https://schema.wazoo.dev/ShapesGraph` are enforced like those at `https://wazoo.dev/ns/worlds#shapes`, and together with them. The new `SHAPES_GRAPHS` export lists both addresses. Inferred facts stored at `https://schema.wazoo.dev/DerivedGraph` are removed when they no longer follow, like those at `https://wazoo.dev/ns/reasoner#derived`. The older addresses are still the ones written.

## 0.16.12

No changes in this release.

## 0.16.11

No changes in this release.

## 0.16.10

No changes in this release.

## 0.16.9

No changes in this release.

## 0.16.8

### Patch Changes

- 83ae8ed: Add `EmbeddingModel` and `modelKey` for worlds with several embedding models of any width, `embeddingModels` in `chunkAndEmbedQuads`, `model` / `models` on search requests, `model` on results and reindex requests, and `fuseRanks` to merge any number of ranked lists. `FakeEmbeddingService` takes a width. Stores adopt these in later releases (#411).

## 0.16.7

### Patch Changes

- Depend on `@wazootech/worlds-client` `^0.9.0`, so an app that installs the current client gets one copy of it, not two.

## 0.16.6

No changes in this release.

## 0.16.5

No changes in this release.

## 0.16.4

### Patch Changes

- 37eefa7: `/rdfjs` drops what only `@wazootech/worlds-indexeddb` used: the `recordingCommit` and `historyLog` options of `RdfjsQuadStore`, and the exports `planPatchProvenance`, `planStoredProvenance`, `InMemoryHistory`, `lowerMark`, `HistoryLog`, `HistoryMark`, `HistorySnapshot` and `PlannedProvenance`.
- 4ddaa86: With provenance on, `RdfjsQuadStore` over a `SqliteStore` imports about 1.8 times as fast. It looks a commit's quads up in one query per 800 quads instead of one per quad, and computes each quad's ID once instead of twice. Any store passed to `RdfjsQuadStore` can do the same by adding the new optional `hasMany` method; one without it works as before. Imports with provenance off, the default, are unchanged.
- 22a37a1: `@wazootech/worlds-postgres`, `@wazootech/worlds-libsql` and `@wazootech/worlds-indexeddb` are parked. 0.16.3 is their last release; use it with SDK 0.16.3. `@wazootech/worlds-sqlite` and `@wazootech/worlds-cloudflare` continue.
- d4af0a6: Add `listFailures`, `checkNarrowFilters` and `narrowFilterFacts` to `@wazootech/worlds-sdk/testing`. `listFailures` turns a suite report into readable lines. `checkNarrowFilters` checks that a store's search applies its filter before its result limit.
- ff7eaca: Let `@wazootech/worlds-sdk/tfjs-use` bundle for browsers. It no longer imports `node:fs`, `node:path` and `node:url`.

## 0.16.3

### Patch Changes

- 1479fc8: `/testing` adds `checkConcurrentWriters`, `checkHistoryAgrees` and `writeRandomCommits`, which test that a store keeps one true history while several connections write at once. `/rdfjs` adds `planStoredProvenance`, which works out a commit's records inside the store's own transaction.

## 0.16.2

### Patch Changes

- 0940f5f: Erasing a fact recorded before history started no longer breaks past states in memory and in IndexedDB. Before, `stateAt` could return a wrong state or not find a commit.
- 0940f5f: `stateAt` in SQLite and libSQL no longer returns a wrong state when another commit lands while it reads. `replayHistory` takes an optional `settled` count, for stores that cannot read everything at one moment.
- d57d64c: The IndexedDB store now keeps provenance records in the database, written in the same transaction as the quads, so they survive a reload and a failed commit leaves none. The SDK adds `planPatchProvenance` and a `recordingCommit` option on `RdfjsQuadStore` for stores that write records with their quads.
- e7c4229: Provenance is now off in every store unless the SDK is created with `provenance: { enabled: true }`, including `createMemoryWorldsSdk`, `RdfjsQuadStore` and `createIndexeddbWorldsSdk`. While it is off, `provenance()` rejects with "Provenance is not configured." and every history call with "History is not configured: turn on provenance."; IndexedDB history now survives reopening the database.

## 0.16.1

### Patch Changes

- e0060bf: `@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
- fc25266: The sqlite, postgres and indexeddb stores now share one payload codec, which the sdk exports from `./quad-store` as `toQuadRecord` and `fromQuadRecord`. Every store now writes a value holding U+0000 escaped, as postgres already did, and still reads every payload older versions wrote.
- 5b779c6: Every store's `match()` and `removeMatches()` now return one stream class, `AsyncQuadStream` from `@wazootech/worlds-sdk/rdfjs`, which replaces `D1QuadStream` and the SQLite `MemoryStream`. A Postgres stream destroyed by a listener no longer reads another page, and SQLite streams now start on the first listener like the others instead of reading synchronously. In pull mode a stream buffers at most 16 unread quads before it stops reading, except IndexedDB, whose cursor cannot pause.
- 9f33b5e: `@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.

## 0.16.0

### Minor Changes

- The Worlds core now releases from one repository at one version. The SDK, its
  tools and its storage packages (SQLite, libSQL, IndexedDB, Postgres and
  Cloudflare) are all 0.16.0 and are tested together before each release, so any
  set of them at the same version works together. Upgrade them together.

### Patch Changes

- 3953846: Browser bundles of the SDK, SHACL, memory and RDF/JS entry points no longer
  need a `node:events` polyfill. Transaction methods return the input stream for
  completion and error events. Consumers can import the `ImportEvents` type from
  `@wazootech/worlds-sdk/quad-store`.

## 0.11.14 (2026-12-13)

### Changed

- TensorFlow.js (`@tensorflow/tfjs`, `@tensorflow/tfjs-core`,
  `@tensorflow/tfjs-backend-wasm`) is now an optional peer dependency. Only
  `@wazootech/worlds-sdk/tfjs-use` needs it; install it yourself to use that
  path. Installing the SDK no longer pulls in `core-js`, so `pnpm add` (pnpm 11)
  no longer fails on its blocked build script.

## 0.11.13 (2026-12-12)

### Added

- `CommitResult.warnings`: a commit's new SHACL results at `sh:Warning` or
  `sh:Info`, which don't block it. `WorldsSdk.import()` returns them, and
  leaves the field out when there are none. A quad store whose `import`
  resolves to nothing still works.
- `WorldsSdk.sparql()` returns an update's warnings the same way, as
  `{ kind: "void", warnings }`; its type is `WorldsSparqlResponse`. A backend
  passes `sparqlTransaction(transaction)` as the engine's `createTransaction`
  to report them. One that passes a `Transaction` as it is still works, without
  warnings.

### Changed

- `@wazootech/sparql-engine` 0.5.18, whose update responses carry the commit's
  value.

## 0.11.12 (2026-12-12)

### Added

- `validateWrite` resolves with `{ warnings }`: the write's new results from
  shapes at `sh:Warning` or `sh:Info`, each with a `severity`. They were
  dropped before. Only violations still block a write. `ValidateWriteResult`
  is exported from `./shacl`.
- `application/trig` as an import and export content type.
- `examples/holon-registries`, a makerspace modelled with named-graph
  registries, a projection, an ASK gate and a SHACL check.

### Changed

- An unknown content type now throws, on import and on export. Before, it was
  read or written as N-Quads, and export labelled the N-Quads with the
  requested type. Media-type parameters such as `; charset=utf-8` are ignored.
- `@wazootech/sparql-engine` 0.5.17: `SERVICE` raises an error instead of
  running against the local store, and `SERVICE SILENT` leaves the solutions
  unchanged.

## 0.11.11 (2026-12-10)

### Added

- History, off by default. Once it starts, the text of each removed fact is
  kept, so the facts stored right after any commit, or at any time since the
  start, can be read back. `WorldsSdk` gains `startHistory`, `stopHistory`,
  `historyStart`, `stateAt` and `erase`;
  `createMemoryWorldsSdk({ history: true })` starts it at once. States from
  before the start are refused with `HistoryUnavailableError`. Stopping
  history deletes the kept text, so turning it on again starts afresh.
- `erase` takes facts out for good: out of the world, with their provenance
  records, the links to them and their kept text. It works with history off,
  and SHACL shapes never refuse it.
- A `commitId` on every provenance record, shared by the records of one commit.
  `import` returns it as `{ commitId }`, ready for `stateAt`; a commit that
  changes nothing has none. `Transaction.commitWithResult` returns it too.
- `runHistoryConformanceSuite` in `./testing`, and a commit ID case in
  `runProvenanceConformanceSuite`. `replayHistory` and `checkHistoryRequest`
  let a storage package read past states the same way.
- `ProvenanceStore.erase`, optional. `InMemoryProvenanceStore` has it.

### Changed

- `WorldsSdkInterface` has the five history methods. Code that implements it
  by hand, rather than through `WorldsSdk`, needs them too.
- `WorldsSdkInterface.import` resolves to a `CommitResult`. Code that types an
  SDK's `import` as `Promise<void>` stops compiling; use `Promise<unknown>`.
  `QuadStoreInterface.import` may return one, so storage packages compile
  unchanged.

## 0.11.10 (2026-12-09)

### Added

- `runProvenanceConformanceSuite` in `./testing`: one set of cases for what a
  storage package records as provenance, so every package with provenance can
  check it records the same thing. `worlds-cloudflare` passes it unchanged.
- `RdfjsQuadStore.createTransaction()`, a transaction that commits through the
  store, provenance included.

### Changed

- The in-memory store records provenance only for real changes, as
  `worlds-cloudflare` does. Writing a quad it already holds adds no record, and
  deleting a quad it doesn't hold adds none. Commits run one at a time.

### Fixed

- In `createMemoryWorldsSdk`, SPARQL UPDATE records provenance. It used to
  write past the quad store and leave no records.

## 0.11.9 (2026-12-08)

### Fixed

- `fromRdfjsTerm` and `toRdfjsTerm` keep RDF 1.2 triple terms. A triple term's
  `value` is now a JSON form of its parts, the same text worlds-libsql and
  worlds-cloudflare already store, so their rows read back unchanged. Before,
  the value was empty and reading it back threw `Unsupported term type: Quad`.
- The parity suite's round-trip check compares exports as datasets, so a
  storage package that exports in a different order or relabels blank nodes no
  longer fails it. It still fails when a quad is lost, changed or duplicated.
- `/wazoo` results decode N-Quads escapes, and a language-tagged literal gets
  `rdf:langString` (or `rdf:dirLangString`), not `xsd:string`. Its terms now
  have `equals()`.

### Added

- `encodeTripleTerm` and `decodeTripleTerm`, from `.` and `./quad-store`.

## 0.11.8 (2026-12-08)

### Fixed

- Committing a quad that holds an RDF 1.2 triple term works. It failed on every
  storage package with `failed to compute content hashes for incoming quads`.
  A triple term in object position hashes in the N-Quads 1.2 form `<<( s p o )>>`.
  Hashes of quads without triple terms don't change.
- A literal's text direction survives `fromRdfjsTerm` and `toRdfjsTerm`, so
  `"x"@en--rtl` no longer reads back as `"x"@en`. `/wazoo` SELECT and CONSTRUCT
  results keep it too, and the SHACL index tells `--ltr` and `--rtl` apart.

### Added

- `@wazootech/worlds-sdk/testing/model-fuzz`: a model-based random test for
  storage packages. It runs random imports, exports and SPARQL updates against a
  backend and the in-memory reference, and checks them after every step.
- `Term.direction`, `QuadRowReader.oDir`, `TextDirection` and `toTextDirection`.

### Changed

- The parity suite now requires triple terms (`rdfStarWorld` is no longer
  optional) and text direction to round-trip. A storage package that doesn't
  store them fails its parity suite after upgrading.

## 0.11.7 (2026-12-05)

### Fixed

- `export()` on a hosted world (`@wazootech/worlds-sdk/wazoo`) returns every quad.
  It returned only the first 1,000, lost the difference between a literal and an
  IRI with the same text, and dropped language tags and datatypes. With
  `format: { kind: "serialized" }` it threw; it now writes the `contentType` asked
  for, as the other stores do. It reads the world as N-Quads and
  follows `X-Next-Offset` when the API pages.

## 0.11.6 (2026-12-03)

### Fixed

- One SPARQL update that changes the same fact twice now keeps the last change. On
  the storage packages that use `Transaction` (SQLite, libSQL and Cloudflare D1),
  `INSERT DATA { X } ; DELETE DATA { X }` left `X` in place when it was already
  stored, and `DELETE DATA { X } ; INSERT DATA { X }` didn't add `X` when it
  wasn't. The in-memory store was right.
- A `Patch` means its deletions, then its insertions. If you copy one into a
  `Transaction`, call `removeQuads` before `addQuads`, or a fact in both is deleted.

### Added

- `runParitySuite` checks this on every storage package. A `ParitySparqlCase` can
  run an `update` before its query. The backend under test must accept SPARQL
  updates.

### Deprecated

- `deduplicateBuffers`: it can't know which of two operations came last. Nothing in
  this package calls it now.

## 0.11.5 (2026-12-03)

### Added

- `@wazootech/worlds-sdk/shacl` checks a write against a world's SHACL shapes
  before it happens. `validateWrite` rejects a write that adds violations, and
  ignores the ones the world already had. The shapes are the quads in the named
  graph `https://wazoo.dev/ns/worlds#shapes`. No storage package calls it yet, so
  nothing is checked unless you call it.

## 0.11.4 (2026-12-02)

### Fixed

- Importing two serialized documents no longer joins their blank nodes. Labels
  started at `b1` in every document, so unnamed nodes from separate imports became
  one node, and so did a label such as `_:x` written in both. A blank node's label
  now comes from the text of its document. Importing the same text again still adds
  nothing.
- Nodes that earlier versions joined stay joined: import those documents again into
  a new world. Importing a document again into a world that has it from an earlier
  version adds its blank nodes once more.
- To use one blank node in several imports, give it an IRI, or pass `quads` or a
  `dataset`, which keep their labels.

## 0.11.3 (2026-12-02)

### Changed

- The package is on npm as `@wazootech/worlds-sdk`. Versions up to 0.11.2 are on
  JSR as `@worlds/sdk`. The exports and their behavior are the same. The package is
  now compiled JavaScript with type declarations instead of TypeScript source, and
  it needs Node.js 22 or newer.
- It depends on `@wazootech/sparql-engine` and `@wazootech/worlds-client`, the new
  names of `@wazoo/sparql-engine` and `@worlds/client`. Move every Wazoo package in
  an app at once, so that it loads one copy of the engine.
- The license is now MIT. Versions already on JSR keep WTFPL.

### Fixed

- `@wazootech/worlds-sdk/ai-sdk` loads when peer dependencies are not installed. It
  used to stop with `Cannot find package 'zod'`.

## 0.11.2 (2026-12-02)

### Added

- `SparqlRequest` accepts `provenance` (`writer`, `source`), as
  `ImportRequest` does, so a backend can record who ran a SPARQL update.
  `SparqlRequest` and `SparqlEngineInterface` are now the SDK's own types;
  `WazooSparqlEngine` still satisfies the interface and ignores the field. The
  in-memory SDK does not record provenance for SPARQL updates.
- `ProvenanceQueryRequest` accepts `limit`, the most quads to return.

### Changed

- `@worlds/sdk/wazoo` uses `@worlds/client` 0.8. Search result ids are the API's
  stable ids instead of `subject#predicate`, so stored ids from earlier versions
  will not match. `reindex` returns the API's real counts instead of zeros.

### Fixed

- `@worlds/sdk/wazoo` search honors `topK` (up to the API's maximum of 100) and
  the `include` and `exclude` filters. It ignored all three.

## 0.11.0 (2026-11-22)

### Added

- `@worlds/sdk/search-index`: `prepareCommit(patch, options)` runs the whole
  pre-write half of a durable commit in the order every backend shares:
  `preparePatch` (filter and hash), `planSearchIndexing`, `selectNovelQuads`
  (honoring a replace import and a backend `keyOf`), then `chunkAndEmbedQuads`,
  all before any write. It returns `{ prepared, plan, novel, rows, replacing }`;
  a deferred import or disabled mode returns empty `rows`, and an embedding
  failure rejects before anything is written. `selectNovel: "when-projecting"`
  lets a backend whose store deduplicates writes (IndexedDB) look up existing
  quads only when it will project. Additive; the existing helpers are unchanged
  and `@worlds/sdk/testing`'s reference commit store now uses it
  ([#265](https://github.com/wazootech/worlds-sdk-ts/issues/265)).

- `@worlds/sdk/search-index`: `rebuildSearchIndex(driver, projection, options)`
  is the page loop every durable backend shares for a full or scoped rebuild. It
  pages quads through a `ChunkRebuildDriver` (`pageQuads`, `writePage`, optional
  `finish`), filters by an include/exclude scope (a scope with no criteria is
  unscoped), chunks and embeds each page before `writePage`, and returns
  `{ processedQuadCount, chunkRowCount }`. Unscoped, the first write clears
  every old row; scoped, each write replaces only its in-scope quads' rows. An
  embedding failure rejects before that page is written. Additive; adoption in
  the backends follows a release
  ([#265](https://github.com/wazootech/worlds-sdk-ts/issues/265)).

## 0.10.0 (2026-11-21)

### Removed

- **Breaking:** `ChunkAndEmbedOptions.onEmbeddingFailure` and
  `ChunkAndEmbedResult.embeddingError` are removed from `chunkAndEmbedQuads`
  (`@worlds/sdk/search-index/quad-chunker`). An embedding failure now always
  rejects with "failed to vectorize literal chunk blocks" before anything is
  written, so the caller can retry; there is no keyword-only "degrade" mode.
  Callers that passed `onEmbeddingFailure` (the option is now an excess
  property) or read `embeddingError` must drop them
  ([#280](https://github.com/wazootech/worlds-sdk-ts/issues/280), decided in
  [#265](https://github.com/wazootech/worlds-sdk-ts/issues/265)).
- **Breaking:** `@worlds/sdk/testing`:
  `CommitConformanceContract.embeddingFailure` narrows from
  `"throws" | "degrades"` to `"throws"` and the suite no longer accepts a
  degrading backend. `ReferenceStoreOptions.degradeOnEmbeddingFailure` is
  removed.

### Added

- `@worlds/sdk/testing`: an optional `failLaterWrite()` hook on
  `CommitConformanceSubject`, an optional `laterWriteFailure` field on
  `CommitConformanceContract`, and an optional `notes` field on the report. With
  the hook, `runCommitConformanceSuite` runs a tenth case that fails a write
  after the commit's quad writes, so atomic backends (nothing left behind) and
  non-atomic backends (cleaned up, or declared with
  `laterWriteFailure: "keeps-written-quads"`) are told apart
  ([#265](https://github.com/wazootech/worlds-sdk-ts/issues/265)). Without the
  hook the case is skipped, `results` is unchanged, and the reason is in
  `report.notes`. All additive.

## 0.9.1

### Fixed

- Type-check under `@wazoo/sparql-engine` 0.5
  ([#268](https://github.com/wazootech/worlds-sdk-ts/issues/268)):
  `RdfjsQuadStore`, `RdfjsSearchIndex`, and the commit helpers now take the new
  `RdfjsStoreLike` (exported from `@worlds/sdk/quad-store`), which accepts every
  RDF/JS `Store` and the engine 0.5 `MemoryStore`, whose mutations no longer
  return a Node `EventEmitter`. The `@wazoo/sparql-engine` requirement is now
  `^0.5.0`.

### Added

- Shared commit and search-projection logic for the `worlds-*` backends
  ([#266](https://github.com/wazootech/worlds-sdk-ts/issues/266), part of
  [#265](https://github.com/wazootech/worlds-sdk-ts/issues/265)). All additive:
  - `@worlds/sdk/quad-store`: `preparePatch`, `selectNovelQuads`, and
    `computeNovelQuads` (include/exclude filter, hashing, and "novel unless
    already stored, or deleted in the same patch").
  - `@worlds/sdk/search-index`: `planSearchIndexing` and
    `DEFAULT_SEARCH_INDEX_ON_IMPORT` (the `searchIndexOnImport` policy, with a
    per-backend default).
  - `@worlds/sdk/search-index/quad-chunker`: `chunkAndEmbedQuads` (chunk and
    embed before any write; throw on an embedding failure).
  - `@worlds/sdk/testing`: `runCommitConformanceSuite`, failure-path conformance
    cases a backend runs against its own commit path.

## 0.9.0

### Added

- `SearchMode` type and optional `SearchResponse.mode` field (Phase C,
  [worlds-cloudflare](https://github.com/wazootech/worlds-cloudflare)):
  `SearchResponse` now carries an optional `mode: SearchMode`
  (`"semantic" | "keyword" | "hybrid" | "fallback"`) mirroring the hosted search
  contract D5 (worlds-api#30), so backends report which search mode actually ran
  instead of leaving consumers to assume semantic. Optional for backward
  compatibility — non-conforming backends omit it.

## 0.8.1

### Added

- Optional `SearchResult.scoreType` field
  ([worlds-cloudflare#30](https://github.com/wazootech/worlds-cloudflare/issues/30)):
  `SearchResult` now carries an optional `scoreType: SearchScoreType`
  (`"rrf" | "cosine" | "unranked"`) so conforming backends can label which
  scoring family `score` expresses, per the hosted search contract D7
  (worlds-api#30). Optional for backward compatibility — backends that have not
  yet conformed simply omit it.

## 0.8.0

### Added

- Shared rrf score normalization mapper
  ([worlds-sdk-ts#206](https://github.com/wazootech/worlds-sdk-ts/issues/206)):
  `normalizeRrfScore(rank, k = 60)` normalizes raw reciprocal rank fusion scores
  to the
  [hosted search contract](https://github.com/wazootech/worlds-api/issues/30) D7
  scale — `score = k / (k + rank)`, rank 0 → 1.0, strictly decreasing, in (0, 1]
  for all finite ranks — as the single normalization point for all backends
  (sqlite, libsql, indexeddb, cloudflare). Exported from
  `@worlds/sdk/search-index` (`src/client/search-index/rrf-score.ts`) along with
  `SearchScoreType` (`"rrf" | "cosine" | "unranked"`) and `DEFAULT_RRF_K` (60).
  `SearchResult.score` docs updated to the contract scale; the hybrid fused-list
  factor is deferred to Phase C
  ([worlds-cloudflare#30](https://github.com/wazootech/worlds-cloudflare/issues/30)).

### Added (test)

- `src/client/search-index/rrf-score.test.ts`: `normalizeRrfScore` coverage for
  rank 0 → 1.0, strict monotone decrease across wide rank ranges, (0, 1] bounds,
  k edge cases (default 60, k = 1, larger-k behavior), asymptotic near-zero at
  far ranks, and RangeError rejection of invalid rank/k
  ([worlds-sdk-ts#206](https://github.com/wazootech/worlds-sdk-ts/issues/206)).

## 0.7.0

### Added

- Re-added `@worlds/sdk/tfjs-use` export subpath
  ([worlds-sdk-ts#188](https://github.com/wazootech/worlds-sdk-ts/issues/188)):
  `UniversalSentenceEncoderEmbeddingService` provides 512-dimensional text
  embeddings using the TF.js Universal Sentence Encoder lite graph model. The
  service implements `EmbeddingService` and uses a unified `Options` constructor
  pattern (`UniversalSentenceEncoderEmbeddingServiceOptions`). USE tokenizer
  (SentencePiece-style vocabulary + trie) is included under
  `src/tfjs-use/tokenizer/`. The download script moved from
  `examples/tfjs-universal-sentence-encoder/download-tfjs-use.ts` to
  `scripts/download-tfjs-use.ts`; run `deno task download:tfjs-use` to cache
  model artifacts for offline use.

### Added (test)

- `src/client/quad-store/rdf-formats.test.ts`: first test suite for
  `rdf-formats.ts` covering FORMATS mapping, getFormat defaults, TriG
  named-graph block parsing, N-Quads graph term parsing, Turtle export
  round-trip with named-graph syntax assertions, exportQuadsResponse serialized
  round-trip, and materializeImportQuads from serialized TriG and dataset
  sources
  ([worlds-sdk-ts#167](https://github.com/wazootech/worlds-sdk-ts/issues/167)).

## 0.6.0

### Breaking

- Renamed public SDK symbols to `Worlds*` prefix for consistency across the org
  ([workspace#86](https://github.com/wazootech/workspace/issues/86)): `Sdk` →
  `WorldsSdk`, `SdkInterface` → `WorldsSdkInterface`, `SdkOptions` →
  `WorldsSdkOptions`, `SdkFactory` → `WorldsSdkFactory` (root barrel and
  `@worlds/sdk/testing`). The in-memory factory is renamed `createMemorySdk` →
  `createMemoryWorldsSdk` (`@worlds/sdk/memory`).

### Migration

```typescript
// Before
import { Sdk, type SdkInterface, type SdkOptions } from "@worlds/sdk";
import { createMemorySdk } from "@worlds/sdk/memory";
import { type SdkFactory } from "@worlds/sdk/testing";
const client = new Sdk({ quadStore, searchIndex, sparqlEngine });

// After
import {
  WorldsSdk,
  type WorldsSdkInterface,
  type WorldsSdkOptions,
} from "@worlds/sdk";
import { createMemoryWorldsSdk } from "@worlds/sdk/memory";
import { type WorldsSdkFactory } from "@worlds/sdk/testing";
const client = new WorldsSdk({ quadStore, searchIndex, sparqlEngine });
```

Backend factory renames are published simultaneously in their respective
packages (see workspace#86 for the full mapping).

## 0.5.0

### Breaking

- Quad IDs changed to `q2.` + base64url(sha256(canonical N-Quads)) — a sync
  canonical N-Quads serializer (`src/client/quad-store/canonical-nquads.ts`)
  replaces the async `rdf-canonize` dependency
  ([worlds-sdk-ts#187](https://github.com/wazootech/worlds-sdk-ts/issues/187)).
  Existing persisted stores are incompatible and must be recreated or reindexed;
  no migration path is provided.
- Removed the `@worlds/sdk/tfjs-universal-sentence-encoder` export. The
  Universal Sentence Encoder embedding service is example code now — copy it
  from
  [`examples/tfjs-universal-sentence-encoder/`](examples/tfjs-universal-sentence-encoder/)
  into your project if you want local, key-free embeddings.

### Changed

- `hashQuads` is synchronous again (no pending-cleanup commit step); callers
  that awaited the old promise shape can drop the `await`.

## 0.3.0

### Breaking

- Removed the `@worlds/sdk/durable-backend` subpath (the provider-seam strategy
  interfaces `ConnectionDriver`, `SchemaBuilder`, `SearchQueryBuilder`) — the
  seam was de-escalated after review: types-only vocabulary with zero published
  consumers and no evidence-backed future adoption (see
  [worlds-sdk-ts#170](https://github.com/wazootech/worlds-sdk-ts/issues/170)
  reopened, executed in
  [worlds-sdk-ts#172](https://github.com/wazootech/worlds-sdk-ts/issues/172)).
  The concrete classes live on as private worlds-libsql vocabulary
  (`LibsqlConnectionDriver` / `LibsqlSchemaBuilder` /
  `LibsqlSearchQueryBuilder`).

## 0.2.1

### Added

- Added the `@worlds/sdk/durable-backend` subpath (types-only provider-seam
  strategy interfaces). Shipped briefly, then de-escalated and removed in 0.3.0.

## 0.2.0

### Breaking

- Renamed the public facade symbols to match the `@worlds/sdk` package (resolves
  [worlds-sdk-ts#169](https://github.com/wazootech/worlds-sdk-ts/issues/169)):
  `Client` → `Sdk`, `ClientInterface` → `SdkInterface`, `ClientOptions` →
  `SdkOptions` (root barrel). The live backend factories (`createLibsqlClient`,
  `createDenokvClient`) are intentionally unchanged — they live in separately
  published backend packages (rename proposal: worlds-libsql#16); the parked
  backends align on the Sdk suffix instead (`createSqliteSdk`, and the planned
  cloudflare factories `createCloudflareSdk`/`createD1Sdk`).
- Removed the Comunica adapter (`@worlds/sdk/comunica`), its vendored
  `jsonld-context-parser`, and the `@comunica/query-sparql-rdfjs-lite`
  dependency. `@wazoo/sparql-engine` (`WazooSparqlEngine`) is now the only
  SPARQL engine; wire it into `Client` exactly as before.
- Dropped the runtime `n3` dependency (resolves
  [worlds-sdk-ts#165](https://github.com/wazootech/worlds-sdk-ts/issues/165),
  option 1 — the client family now re-bases on `@wazoo/sparql-engine`
  primitives). Term construction, the default in-memory store, and RDF
  parsing/serialization all come from the engine (zero npm runtime deps):
  - `DataFactory` from `@wazoo/sparql-engine` replaces `n3`'s in `quad-store`
    (`term`, `quad`, `transaction`, `quad-row-reader`), search-result id
    building, and the durable backends' row readers.
  - `RdfjsQuadStore`'s default backend is the engine's `MemoryStore` instead of
    `N3.Store`.
  - RDF formats now use the engine's `parseTurtleQuads` / `serializeTurtle`
    (Turtle/TriG/N-Quads/N-Triples). `RdfFormat.n3Format` is renamed to
    `RdfFormat.engineFormat`; `text/n3` maps to the Turtle writer (the N3 subset
    that is valid Turtle/TriG). Requires `@wazoo/sparql-engine@^0.4.0` (the new
    parser/writer exports).

## 0.1.0

### Breaking

- Renamed the package from `@worlds/client` to `@worlds/sdk`, and the repository
  from `wazootech/worlds-client-ts` to `wazootech/worlds-sdk-ts`. The
  `worlds-client-ts` name now refers to the generated data-plane HTTP client
  (mirroring `wazoo-client-ts`). Update imports: `@worlds/client` →
  `@worlds/sdk`; all export subpaths are unchanged (e.g. `@worlds/client/rdfjs`
  becomes `@worlds/sdk/rdfjs`).

## 0.0.19

### Changed

- Default the in-memory SPARQL engine to `@wazoo/sparql-engine`
  (`WazooSparqlEngine`), keeping Comunica as the compatible alternative via
  `@worlds/sdk/comunica`.
- Reconcile `SparqlEngineInterface` with `@wazoo/sparql-engine` under the
  identical-spec policy: add the `construct` result variant and RDF 1.2
  `its:dir` literal direction, and collapse `SparqlRequest.query`/`update` into
  a single required `query` field.

## 0.11.0 (2026-11-22)

### Breaking

- Removed exported `Adapter`. **`ClientInterface`** is the public contract;
  **`Client`** is the exported class
  (`new Client({ quadStore, searchIndex,
sparqlEngine? })`). Durable backends:
  `createLibsqlClient`, `createDenokvClient`. **Removed `createRdfjsClient`** —
  wire in-memory N3 with `RdfjsQuadStore` / `RdfjsSearchIndex` explicitly.
- Renamed `createLibsqlAdapter` → `createLibsqlClient` (and matching
  `LibsqlClientOptions`). Same pattern for RDF/JS and Deno KV.
- Removed `createLibsqlClientFromStores`, `createLibsqlClientInfrastructure`,
  `createLibsqlStores`, `createDenokvStores`. Custom assembly uses explicit
  `new Client({ quadStore, searchIndex, sparqlEngine? })`.
- Narrowed `@worlds/sdk/adapters/libsql` and `@worlds/sdk/adapters/denokv`
  exports to factory entry points, suffixed stores, and search helpers; SQL/KV
  internals are in-repo only under durable adapter seam folders such as
  `libsql/rdfjs-store/sql/` and `denokv/rdfjs-store/kv/`.
- Renamed `rebuildSearchIndex` → **`reindex`**; `RebuildSearchIndexRequest` /
  `RebuildSearchIndexResponse` → `ReindexRequest` / `ReindexResponse`. RDF/JS
  and Deno KV `reindex()` succeed as documented no-ops.
- **`ImportLifecycle`** (`beforeImport` / `afterImport`) runs on import commits
  via `commitBufferedPatch` when `PatchCommitContext.importMode` is set. Durable
  factories wire flat `beforeImport` / `afterImport` onto `*RdfjsStore` (not
  `*QuadStore`). Import and SPARQL UPDATE both buffer patches through `commit()`
  → `commitBufferedPatch` → `commitPatchTo*`. Replace import: LibSQL wipes
  `quads`/`chunks` in `commitPatchToLibsql`; Deno KV generation-swap in
  `commitPatchToDenokv`. `createLibsqlPersistHooks` and
  `createDenokvPersistHooks` return
  `{ commitHandler, beforeImport, afterImport
}` and map `searchIndexOnImport`
  for projection and deferred reindex.
- Renamed **`commit-sync`** → **`import-lifecycle`** (root barrel export).
  Removed **`CommitSyncState`**; use flat `commitHandler` and optional
  `importLifecycle` on `*RdfjsStore`.
- Renamed **`createLibsqlCommitSync`** → **`createLibsqlPersistHooks`**;
  **`createDenokvCommitSync`** → **`createDenokvPersistHooks`**.
- Renamed **`BufferedRdfjsPatchState`** → **`RdfjsPatchBuffer`**;
  **`flushCommit`** → **`flushBuffer`**; **`deduplicatePatchBuffers`** →
  **`deduplicateBuffers`**; **`CommittingRdfjsStore`** →
  **`ImportCommitTarget`**; **`createRdfjsCommittingStore`** →
  **`createImportCommitTarget`**.
- Renamed `@worlds/sdk/rdfjs-store` → **`@worlds/sdk/quad-store`** (shared patch
  buffering and import orchestration). Adapter `*RdfjsStore` implementations
  remain under `@worlds/sdk/adapters/*/rdfjs-store/`.
- Removed dead `wire-durable-client.ts` stub (logic lives in durable factories).

### Migration

```typescript
// Before
import { Client } from "@worlds/sdk";
import { createLibsqlAdapter } from "@worlds/sdk/adapters/libsql";
const client = new Client(
  await createLibsqlAdapter({ client: db, queryEngine }),
);
await client.rebuildSearchIndex();

// After
import { createLibsqlClient } from "@worlds/sdk/adapters/libsql";
const client = await createLibsqlClient({ client: db, queryEngine });
await client.reindex();

// Shared buffering (was @worlds/sdk/rdfjs-store)
import { importViaBufferedRdfjsStore } from "@worlds/sdk/quad-store";

// In-memory (replaces createRdfjsClient)
import { Client } from "@worlds/sdk";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@worlds/sdk/adapters/rdfjs";
import { ComunicaSparqlEngine } from "@worlds/sdk/adapters/comunica";
import { Store } from "n3";

const store = new Store();
const memoryClient = new Client({
  quadStore: new RdfjsQuadStore(store),
  searchIndex: new RdfjsSearchIndex(store),
  sparqlEngine: new ComunicaSparqlEngine({ queryEngine, store }),
});
```

### Changed

- Removed misnamed LibSQL query helpers `buildHydrateQuery` and
  `buildHydrateQuadsPageQuery` from `LibsqlQueryBuilder` (not exported from
  `@worlds/sdk/adapters/libsql`; breaking only for deep imports of
  `libsql-query-builder.ts`). `rebuildLibsqlSearchIndexFromQuads` now
  keyset-pages via `buildMatchQuadsQuery` with `filterQuads` in TypeScript for
  include/exclude.
- Durable `LibsqlQuadStore` and `DenokvQuadStore` extend shared
  `BufferedRdfjsQuadStore` (`@worlds/sdk/quad-store`), delegating import and
  export to `importViaBufferedRdfjsStore` / `exportFromRdfjsStore`.
- LibSQL SPARQL is configured by passing a Comunica `queryEngine` directly into
  adapter options (no `createSparqlEngine` callback or factory helper).
- Deno KV SPARQL reads through a KV-backed RDF/JS store (no per-query N3
  hydration).
- Deno KV `import({ mode: "replace" })` uses an atomic dataset-generation
  pointer instead of prefix-wide deletes; `match()`, `export`, and search scan
  the active generation only.
- Deno KV quad index `match()` routing is covered by LibSQL-aligned integration
  tests (predicate-, object-, and graph-first patterns).
- Deno KV `replace` garbage-collects orphaned generation keys, adds `idx_sopg`
  (subject+object) index family, and exposes `countQuads` on `DenokvRdfjsStore`
  for Comunica cardinality hints.
- Deno KV quad index defaults to **seven** quad-native index families (`psog`,
  `opsg` added for full S-P-O-G coverage); re-import or `replace` to backfill
  index keys on existing KV data.

### Breaking

- Removed `@worlds/sdk/adapters/libsql-n3` (`createLibsqlN3Adapter`) and
  `@worlds/sdk/quad-store/n3` (`createProxiedN3Store`).
- Removed `createComunicaSparqlEngineFactory` and `createSparqlEngine` adapter
  callbacks; pass `queryEngine` into adapter options instead.
- Renamed `LibsqlStore` / `LibsqlStoreOptions` to `LibsqlRdfjsStore` /
  `LibsqlRdfjsStoreOptions`. LibSQL `client.import` / `export` now go through
  `LibsqlQuadStore` instead of generic `RdfjsQuadStore`.
- Removed `createLibsqlClientFromRdfjsStore`; use
  `createLibsqlClientFromStores`.
- Added `createDenokvClientFromStores` for Deno KV adapter assembly.
- Organized durable adapter internals into seam folders such as `rdfjs-store/`,
  `quad-store/`, and `search-index/`.

### Migration

```typescript
// Before
import { ComunicaSparqlEngine } from "@worlds/sdk/adapters/comunica";

createSparqlEngine: ({ store }) =>
  new ComunicaSparqlEngine({ queryEngine, store }),

// After
queryEngine,
```

```typescript
// Before
import { LibsqlStore } from "@worlds/sdk/adapters/libsql";

// After
import { LibsqlQuadStore, LibsqlRdfjsStore } from "@worlds/sdk/adapters/libsql";
```

Most apps keep using `createLibsqlClient` unchanged:

```typescript
import { createLibsqlClient } from "@worlds/sdk/adapters/libsql";

const adapter = await createLibsqlClient({ client, queryEngine });
```

Custom LibSQL assembly (removed `createLibsqlClientFromStores` and
`createLibsqlClientInfrastructure`; prefer `createLibsqlClient` when possible):

```typescript
import { Client } from "@worlds/sdk";
import { ComunicaSparqlEngine } from "@worlds/sdk/adapters/comunica";
import {
  createLibsqlClient,
  LibsqlQuadStore,
  LibsqlRdfjsStore,
  LibsqlSearchIndex,
} from "@worlds/sdk/adapters/libsql";

// Default path (recommended):
const adapter = await createLibsqlClient({ client, queryEngine });

// Advanced warm-start: mirror create-libsql-client.ts wiring, then:
const customAdapter = new Client({
  quadStore: libsqlQuadStore,
  searchIndex: libsqlSearchIndex,
  sparqlEngine: new ComunicaSparqlEngine({
    queryEngine,
    store: libsqlRdfjsStore,
  }),
});
```

If you wrapped `LibsqlStore` with `RdfjsQuadStore` for `client.import`:

```typescript
// Before
new RdfjsQuadStore({ rdfjsStore: libsqlStore, importLifecycle });

// After
new LibsqlQuadStore({ libsqlRdfjsStore, importLifecycle });
```

Deno KV custom assembly (removed `createDenokvClientFromStores`; prefer
`createDenokvClient` when possible):

```typescript
import { Client } from "@worlds/sdk";
import {
  createDenokvClient,
  DenokvQuadStore,
  DenokvRdfjsStore,
  DenokvSearchIndex,
} from "@worlds/sdk/adapters/denokv";

const adapter = createDenokvClient({ kv, keyPrefix, queryEngine });

// Advanced: mirror create-denokv-client.ts, then pass stores to Client.
const customAdapter = new Client({
  quadStore: denokvQuadStore,
  searchIndex: new DenokvSearchIndex({ kv, keyPrefix }),
  sparqlEngine,
});
```

Shared import helpers (`getFormat`, `parseQuads`, `materializeImportQuads`) are
exported from `@worlds/sdk/quad-store` (no new export subpath).

## 0.0.15

### Breaking

- Removed `@worlds/sdk/adapters/libsql/n3`. Use `@worlds/sdk/adapters/libsql-n3`
  (`createLibsqlN3Adapter`).
- Removed `@worlds/sdk/adapters/rdfjs/n3`. N3 patch capture moved to
  `@worlds/sdk/quad-store/n3` as `createProxiedN3Store` (formerly `proxyStore`
  on the old path).
- Removed libsql SPARQL query-pattern helper exports; use inline SPARQL strings
  in application code.
- Renamed `ClientOptions` to `Adapter`. The interface describes the composed
  adapter bridging platform-specific infrastructure to the generic `Client`, not
  passive configuration.
- Renamed all adapter factory functions to match:
  - `createRdfjsClientOptions` -> `createRdfjsClient`
  - `createLibsqlClientOptions` -> `createLibsqlClient`
  - `createLibsqlN3ClientOptions` -> `createLibsqlN3Adapter`
  - `createDenokvClientOptions` -> `createDenokvClient`
- Factory source files renamed for file-symbol alignment (e.g.
  `create-libsql-client.ts` -> `create-libsql-client.ts`).

### Added

- `mergePatches` on `@worlds/sdk/quad-store` for concatenating drained N3 patch
  batches before persistence.
- `@worlds/sdk/quad-store/n3` (`createProxiedN3Store`).

### Migration

```typescript
// Before
import { createLibsqlN3Adapter } from "@worlds/sdk/adapters/libsql/n3";

// After
import { createLibsqlN3Adapter } from "@worlds/sdk/adapters/libsql-n3";
```

```typescript
// Before
const client = new Client(await createLibsqlClientOptions({ client: db }));

// After
const client = new Client(await createLibsqlClient({ client: db }));
```

```typescript
// Before
import { proxyStore } from "@worlds/sdk/adapters/rdfjs/n3";

// After
import { createProxiedN3Store } from "@worlds/sdk/quad-store/n3";
import { mergePatches } from "@worlds/sdk/quad-store";

const { store, drainPatches } = createProxiedN3Store(baseStore);
const patch = mergePatches(drainPatches());
```

## 0.0.14

### Added

- `createComunicaSparqlEngineFactory` and
  `createComunicaLibsqlSparqlEngineFactory` on `@worlds/sdk/adapters/comunica` —
  preset helpers that return typed `createSparqlEngine` callbacks for standard
  Comunica wiring.

## 0.0.13

### Breaking

- Removed `createLibsqlClient`, `createLibsqlN3Client`, `createRdfjsClient`, and
  `createDenokvClient`. Use `new Client(await createXClientOptions(...))` (or
  `new Client(createXClientOptions(...))` when synchronous).

### Migration

```typescript
// Before
const client = await createLibsqlClient({ client: db });

// After
import { Client } from "@worlds/sdk";
const client = new Client(await createLibsqlClientOptions({ client: db }));
```

### Examples

- Merged `examples/libsql-hello-world` into
  `examples/libsql-long-running/quad index.ts`.
- Split LibSQL deployment examples into `libsql-long-running` and
  `libsql-n3-warm-container`, each with `quad index.ts` and `n3.ts`.
