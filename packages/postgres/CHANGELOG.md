# @wazootech/worlds-postgres

## 0.16.3

### Patch Changes

- 1479fc8: Fix every write failing with `cannot call json_to_recordset on a scalar` on a real Postgres server through `postgres` (postgres.js). Search filters send their JSON the same corrected way. Several processes can now open an empty database at the same time. With provenance on, a commit no longer fails with `CommitConflictError` after losing several races. Record times no longer go back when the writers' clocks disagree.
- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3
  - @wazootech/worlds-sqlite@0.16.3

## 0.16.2

### Patch Changes

- 8648caa: Postgres can keep durable provenance and history: pass `provenance: { enabled: true }` to `createPostgresWorldsSdk`, and each commit records what it changed in the same transaction as its quads. `PostgresRdfjsStore.addQuad` and `removeQuad` now commit like any other write, so they also update search chunks. `flush()` now rejects when one of those writes failed, instead of hiding the failure.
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

- 1f21a69: The sqlite, postgres and indexeddb stores now key quads with the engine's `termKey`, which escapes `\` and `|`, so a term holding those characters (or U+0000, in indexeddb) can no longer get the wrong key or share one with another term. Opening an older database re-keys the affected rows once, in one transaction, and leaves the rest as they are.
- e0060bf: `@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
- fc25266: The sqlite, postgres and indexeddb stores now share one payload codec, which the sdk exports from `./quad-store` as `toQuadRecord` and `fromQuadRecord`. Every store now writes a value holding U+0000 escaped, as postgres already did, and still reads every payload older versions wrote.
- 5b779c6: Every store's `match()` and `removeMatches()` now return one stream class, `AsyncQuadStream` from `@wazootech/worlds-sdk/rdfjs`, which replaces `D1QuadStream` and the SQLite `MemoryStream`. A Postgres stream destroyed by a listener no longer reads another page, and SQLite streams now start on the first listener like the others instead of reading synchronously. In pull mode a stream buffers at most 16 unread quads before it stops reading, except IndexedDB, whose cursor cannot pause.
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
