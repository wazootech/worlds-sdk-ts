# @wazootech/worlds-indexeddb

## 0.16.3

### Patch Changes

- 1479fc8: Fix provenance records and past states going wrong when several tabs write one database at once: a commit's records are now worked out inside its own write transaction. An open tab no longer blocks a later release from upgrading the database. Record times no longer go back when the writers' clocks disagree.
- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3

## 0.16.2

### Patch Changes

- 0940f5f: Erasing a fact recorded before history started no longer breaks past states in memory and in IndexedDB. Before, `stateAt` could return a wrong state or not find a commit.
- d57d64c: The IndexedDB store now keeps provenance records in the database, written in the same transaction as the quads, so they survive a reload and a failed commit leaves none. The SDK adds `planPatchProvenance` and a `recordingCommit` option on `RdfjsQuadStore` for stores that write records with their quads.
- e7c4229: Provenance is now off in every store unless the SDK is created with `provenance: { enabled: true }`, including `createMemoryWorldsSdk`, `RdfjsQuadStore` and `createIndexeddbWorldsSdk`. While it is off, `provenance()` rejects with "Provenance is not configured." and every history call with "History is not configured: turn on provenance."; IndexedDB history now survives reopening the database.
- Updated dependencies [0940f5f]
- Updated dependencies [0940f5f]
- Updated dependencies [d57d64c]
- Updated dependencies [e7c4229]
  - @wazootech/worlds-sdk@0.16.2

## 0.16.1

### Patch Changes

- 1f21a69: The sqlite, postgres and indexeddb stores now key quads with the engine's `termKey`, which escapes `\` and `|`, so a term holding those characters (or U+0000, in indexeddb) can no longer get the wrong key or share one with another term. Opening an older database re-keys the affected rows once, in one transaction, and leaves the rest as they are.
- e0060bf: `@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
- fc25266: The sqlite, postgres and indexeddb stores now share one payload codec, which the sdk exports from `./quad-store` as `toQuadRecord` and `fromQuadRecord`. Every store now writes a value holding U+0000 escaped, as postgres already did, and still reads every payload older versions wrote.
- 5b779c6: Every store's `match()` and `removeMatches()` now return one stream class, `AsyncQuadStream` from `@wazootech/worlds-sdk/rdfjs`, which replaces `D1QuadStream` and the SQLite `MemoryStream`. A Postgres stream destroyed by a listener no longer reads another page, and SQLite streams now start on the first listener like the others instead of reading synchronously. In pull mode a stream buffers at most 16 unread quads before it stops reading, except IndexedDB, whose cursor cannot pause.
- 9f33b5e: `@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.
- Updated dependencies [e0060bf]
- Updated dependencies [fc25266]
- Updated dependencies [5b779c6]
- Updated dependencies [9f33b5e]
  - @wazootech/worlds-sdk@0.16.1

## 0.16.0

### Minor Changes

- The Worlds core now releases from one repository at one version. The SDK, its
  tools and its storage packages (SQLite, libSQL, IndexedDB, Postgres and
  Cloudflare) are all 0.16.0 and are tested together before each release, so any
  set of them at the same version works together. Upgrade them together.

### Patch Changes

- Updated dependencies [3953846]
- Updated dependencies
  - @wazootech/worlds-sdk@0.16.0
