# @wazootech/worlds-libsql

## 0.16.3

### Patch Changes

- 1479fc8: Fix clients failing with `malformed database schema` when several open an empty remote database at once. Opening a database no longer leaves a moment in which another client's new text misses the search index.
- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3
  - @wazootech/worlds-sqlite@0.16.3

## 0.16.2

### Patch Changes

- 792b8ce: libSQL can record provenance and keep history: pass `provenance: { enabled: true }` to `createLibsqlWorldsSdk`, and `provenance`, `startHistory`, `stateAt` and `erase` work as they do on D1 and in memory. The records are decided and written in the commit's own batch, with SQL shared through `@wazootech/worlds-sqlite/sql-core`.
- Updated dependencies [0940f5f]
- Updated dependencies [0940f5f]
- Updated dependencies [d57d64c]
- Updated dependencies [792b8ce]
- Updated dependencies [e7c4229]
- Updated dependencies [2fb6779]
  - @wazootech/worlds-sdk@0.16.2
  - @wazootech/worlds-sqlite@0.16.2

## 0.16.1

### Patch Changes

- e0060bf: `@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
- 9f33b5e: `@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.
- Updated dependencies [1f21a69]
- Updated dependencies [e0060bf]
- Updated dependencies [fc25266]
- Updated dependencies [5b779c6]
- Updated dependencies [9f33b5e]
  - @wazootech/worlds-sqlite@0.16.1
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
  - @wazootech/worlds-sqlite@0.16.0
