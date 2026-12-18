---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-libsql": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-postgres": patch
"@wazootech/worlds-cloudflare": patch
"@wazootech/worlds-indexeddb": patch
---

`@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
