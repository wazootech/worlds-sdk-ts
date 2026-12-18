---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-indexeddb": patch
"@wazootech/worlds-postgres": patch
"@wazootech/worlds-cloudflare": patch
---

Every store's `match()` and `removeMatches()` now return one stream class, `AsyncQuadStream` from `@wazootech/worlds-sdk/rdfjs`, which replaces `D1QuadStream` and the SQLite `MemoryStream`. A Postgres stream destroyed by a listener no longer reads another page, and SQLite streams now start on the first listener like the others instead of reading synchronously. In pull mode a stream buffers at most 16 unread quads before it stops reading, except IndexedDB, whose cursor cannot pause.
