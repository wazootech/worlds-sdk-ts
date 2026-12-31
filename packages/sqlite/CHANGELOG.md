# @wazootech/worlds-sqlite

## 0.16.16

### Patch Changes

- 3d1ed41: The packages now need `@wazootech/sparql-engine` 0.6.1 or later. Some queries return different results with it, such as those with invalid numbers, relative IRIs or annotations: read its [release notes](https://github.com/wazootech/sparql-engine/blob/main/CHANGELOG.md) and check a copy of your data first. If your app installs the engine itself, move it to 0.6.1 in the same step, so that only one copy is loaded.
- 0ed69d5: SQLite now looks up a predicate, an object, or both within a graph without scanning and sorting the graph. Existing files build the new indexes on first open. This can take time and requires additional disk space, and other processes that use the file may get "database is locked" until it finishes.
- Updated dependencies [3d1ed41]
  - @wazootech/worlds-sdk@0.16.16

## 0.16.15

### Patch Changes

- 5748b74: Keyword search now finds a text that holds any word of the query, instead of requiring every word. "payment timeout" finds "a timeout may still charge the card", and texts that match more of the query rank higher. In-memory search now matches whole words too, instead of the whole query as one piece of text, and respects `topK` and `minScore`. A query searches for at most 32 distinct words.
- Updated dependencies [5748b74]
- Updated dependencies [2ba7936]
  - @wazootech/worlds-sdk@0.16.15

## 0.16.14

### Patch Changes

- Updated dependencies [5893946]
  - @wazootech/worlds-sdk@0.16.14

## 0.16.13

### Patch Changes

- Updated dependencies [826f5a0]
  - @wazootech/worlds-sdk@0.16.13

## 0.16.12

### Patch Changes

- @wazootech/worlds-sdk@0.16.12

## 0.16.11

### Patch Changes

- @wazootech/worlds-sdk@0.16.11

## 0.16.10

### Patch Changes

- @wazootech/worlds-sdk@0.16.10

## 0.16.9

### Patch Changes

- @wazootech/worlds-sdk@0.16.9

## 0.16.8

### Patch Changes

- a5cae0e: SQLite stores take `embeddingModels`: each model gets its own vec0 table at its own width (up to 8192, repeats allowed), and search picks models with `model` or `models`. Search scores are now on the contract's RRF scale with `scoreType: "rrf"` and a `mode`, so `minScore` works. Stores configured with `embeddingService` keep `chunks_vec` unchanged.
- Updated dependencies [83ae8ed]
  - @wazootech/worlds-sdk@0.16.8

## 0.16.7

### Patch Changes

- Updated dependencies
  - @wazootech/worlds-sdk@0.16.7

## 0.16.6

### Patch Changes

- @wazootech/worlds-sdk@0.16.6

## 0.16.5

### Patch Changes

- @wazootech/worlds-sdk@0.16.5

## 0.16.4

### Patch Changes

- 4ddaa86: With provenance on, `RdfjsQuadStore` over a `SqliteStore` imports about 1.8 times as fast. It looks a commit's quads up in one query per 800 quads instead of one per quad, and computes each quad's ID once instead of twice. Any store passed to `RdfjsQuadStore` can do the same by adding the new optional `hasMany` method; one without it works as before. Imports with provenance off, the default, are unchanged.
- Updated dependencies [37eefa7]
- Updated dependencies [4ddaa86]
- Updated dependencies [22a37a1]
- Updated dependencies [d4af0a6]
- Updated dependencies [ff7eaca]
  - @wazootech/worlds-sdk@0.16.4

## 0.16.3

### Patch Changes

- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3

## 0.16.2

### Patch Changes

- 0940f5f: `stateAt` in SQLite and libSQL no longer returns a wrong state when another commit lands while it reads. `replayHistory` takes an optional `settled` count, for stores that cannot read everything at one moment.
- 792b8ce: libSQL can record provenance and keep history: pass `provenance: { enabled: true }` to `createLibsqlWorldsSdk`, and `provenance`, `startHistory`, `stateAt` and `erase` work as they do on D1 and in memory. The records are decided and written in the commit's own batch, with SQL shared through `@wazootech/worlds-sqlite/sql-core`.
- 2fb6779: SQLite can record provenance and keep history: pass `provenance: { enabled: true }` to `createSqliteWorldsSdk`, and `provenance`, `startHistory`, `stateAt` and `erase` work as they do on D1, libSQL and in memory. The quads table gains a `quad_id` column (schema version 2), which an older database adds and fills the first time it opens.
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
